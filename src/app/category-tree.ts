import {
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  Injector,
  afterNextRender,
  computed,
  effect,
  inject,
  input,
  linkedSignal,
  output,
  signal,
  untracked,
} from "@angular/core";
import { TranslatePipe } from "@ngx-translate/core";
import { CategoryNode, findCategory, searchCategories } from "./category";
import { folded } from "./folded";
import { I18n } from "./i18n";
import { Icon } from "./icon";

/** The pause, in milliseconds, after which typing starts another name, as in Chrome's own lists. */
export const typingPause = 1000;

interface Row {
  id: string;
  name: string;
  level: number;
  position: number;
  siblings: number;
  parent: string;
  expandable: boolean;
  expanded: boolean;
}

/**
 * The independent category hierarchies beneath the internal root. It is one Tab stop, and the
 * arrow keys move through it as WAI-ARIA describes: Up and Down between the rows, Right to open
 * a category or enter it, and Left to close it or go to its parent. Typing the start of a name
 * moves to the next row that begins so. While a search is typed it holds the categories that match
 * and the ones above them, and a category that matches can be opened to show everything within it.
 */
@Component({
  selector: "cedar-category-tree",
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [Icon, TranslatePipe],
  template: `
    @if (rows().length) {
      <!-- eslint-disable-next-line @angular-eslint/template/interactive-supports-focus -- One of the rows takes focus, and the tree handles the keys and clicks they receive. -->
      <div
        role="tree"
        [attr.aria-label]="'Categories.Title' | translate"
        (keydown)="key($event)"
        (click)="click($event)"
      >
        @for (row of rows(); track row.id) {
          <div
            role="treeitem"
            [class.is-root-entry]="row.level === 1"
            [attr.data-category]="row.id"
            [attr.aria-level]="row.level"
            [attr.aria-posinset]="row.position"
            [attr.aria-setsize]="row.siblings"
            [attr.aria-expanded]="row.expandable ? row.expanded : null"
            [attr.aria-selected]="row.id === selected()"
            [attr.tabindex]="row.id === stop() ? 0 : -1"
            [style.--level]="row.level - 1"
          >
            <span class="toggle">
              @if (row.expandable) {
                <cedar-icon [name]="row.expanded ? 'chevron-down' : 'chevron-right'" />
              }
            </span>
            <span class="name">{{ row.name }}</span>
          </div>
        }
      </div>
    } @else if (query().trim()) {
      <p>{{ "Categories.NoMatches" | translate }}</p>
    } @else {
      <p>{{ "Categories.Empty" | translate }}</p>
    }
  `,
  styleUrl: "./category-tree.scss",
})
export class CategoryTree {
  readonly root = input.required<CategoryNode>();
  readonly query = input("");
  readonly selected = input("");
  /** A category just added, which is brought into the tree although it is not selected. */
  readonly added = input("");
  readonly picked = output<string>();
  private readonly i18n = inject(I18n);
  private readonly injector = inject(Injector);
  private readonly host: ElementRef<HTMLElement> = inject(ElementRef);
  private readonly open = signal<ReadonlySet<string>>(new Set());
  private readonly active = signal("");
  /** The start of a name being typed in the tree, and when its last letter was. */
  private typed = "";
  private typedAt = 0;
  private readonly search = computed(() => {
    this.i18n.version();
    return searchCategories(this.root(), this.query(), this.i18n.language);
  });
  /** What the person opened or closed in the search now typed. Another search starts afresh. */
  private readonly openInSearch = linkedSignal<string, ReadonlyMap<string, boolean>>({
    source: () => this.query().trim(),
    computation: () => new Map(),
  });

  constructor() {
    // The categories above the selected one and one just added are opened, so that both are in the tree.
    effect(() => {
      const wanted = [this.selected(), this.added()].flatMap((id) => findCategory(this.root(), id) ?? []);
      const above = wanted.flatMap(({ path }) => path.slice(1, -1).map((c) => c["@id"]));
      untracked(() => {
        this.open.update((open) => new Set([...open, ...above]));
        this.openInSearch.update((open) => new Map([...open, ...above.map((id) => [id, true] as const)]));
      });
      const last = wanted.at(-1)?.node["@id"];
      if (last) afterNextRender(() => this.scrollTo(last), { injector: this.injector });
    });
    // Tab reaches the selected category, however it came to be selected.
    effect(() => {
      const id = this.selected();
      if (id) untracked(() => this.active.set(id));
    });
  }
  private item(id: string) {
    return [...this.host.nativeElement.querySelectorAll<HTMLElement>("[role=treeitem]")].find(
      (item) => item.dataset["category"] === id,
    );
  }
  /** Bring a category into view where the tree scrolls by itself, leaving the page where it is. */
  private scrollTo(id: string) {
    const item = this.item(id)?.getBoundingClientRect();
    if (!item) return;
    const list = this.host.nativeElement;
    const { top, bottom } = list.getBoundingClientRect();
    if (item.top < top) list.scrollTop -= top - item.top;
    else if (item.bottom > bottom) list.scrollTop += item.bottom - bottom;
  }
  /** The row Tab reaches, once drawn. */
  stopItem() {
    return this.item(this.stop());
  }

  readonly rows = computed((): Row[] => {
    this.i18n.version();
    const root = this.root();
    const search = this.search();
    const order = new Intl.Collator(this.i18n.language, { numeric: true, sensitivity: "base" });
    const rows: Row[] = [];
    // `within` is whether the categories lie in one the search finds, which holds all of them.
    const add = (siblings: CategoryNode[], level: number, parent: string, within: boolean) => {
      const visible = siblings
        .filter((node) => within || search?.shown.has(node["@id"]))
        .sort((a, b) => order.compare(a["schema:name"], b["schema:name"]));
      visible.forEach((node, index) => {
        const id = node["@id"];
        const all = within || !!search?.matches.has(id);
        const holdsMatch = node.children.some((c) => search?.shown.has(c["@id"]));
        const expandable = all ? node.children.length > 0 : holdsMatch;
        const expanded =
          expandable && (search ? (this.openInSearch().get(id) ?? holdsMatch) : this.open().has(id));
        rows.push({
          id,
          level,
          parent,
          expanded,
          name: node["schema:name"],
          position: index + 1,
          siblings: visible.length,
          expandable,
        });
        if (expanded) add(node.children, level + 1, id, all);
      });
    };
    add(root.children, 1, "", !search);
    return rows;
  });
  /** The row Tab reaches: the one last moved to, or else the selected one, or else the first. */
  readonly stop = computed(() => {
    const rows = this.rows();
    return (
      [this.active(), this.selected()].find((id) => rows.some((row) => row.id === id)) ?? rows[0]?.id ?? ""
    );
  });

  choose(row: Row) {
    this.active.set(row.id);
    this.picked.emit(row.id);
  }
  click(event: MouseEvent) {
    const target = event.target as Element;
    const id = target.closest<HTMLElement>("[role=treeitem]")?.dataset["category"];
    const row = this.rows().find((row) => row.id === id);
    if (!row) return;
    this.active.set(row.id);
    if (row.expandable && target.closest(".toggle")) this.toggle(row);
    else this.choose(row);
  }
  private toggle(row: Row) {
    if (this.search()) {
      this.openInSearch.update((open) => new Map(open).set(row.id, !row.expanded));
      return;
    }
    this.open.update((open) => {
      const next = new Set(open);
      if (!next.delete(row.id)) next.add(row.id);
      return next;
    });
  }
  /**
   * The row to move to for the name being typed. More letters keep a row that still fits, and one
   * letter typed again goes on to the next row that begins with it.
   */
  private typedRow(rows: Row[], index: number) {
    const language = this.i18n.language;
    const text = folded(this.typed, language);
    const next = (start: string, from: number) =>
      [...rows.slice(from), ...rows.slice(0, from)].find((row) => folded(row.name, language).startsWith(start));
    const letter = text.charAt(0);
    if (text.length > 1) {
      const row = next(text, index);
      if (row || text !== letter.repeat(text.length)) return row;
    }
    return next(letter, index + 1);
  }
  key(event: KeyboardEvent) {
    if (event.altKey || event.ctrlKey || event.metaKey) return;
    const rows = this.rows();
    const index = rows.findIndex((row) => row.id === this.stop());
    const row = rows[index];
    if (!row) return;
    const focus = (target: Row | undefined) => {
      if (!target) return;
      this.active.set(target.id);
      afterNextRender(
        () => this.item(target.id)?.focus(),
        { injector: this.injector },
      );
    };
    if (event.timeStamp - this.typedAt > typingPause) this.typed = "";
    // A space belongs to a name being typed, and otherwise picks the category.
    if (event.key.length === 1 && !event.isComposing && (event.key !== " " || this.typed)) {
      this.typed += event.key;
      this.typedAt = event.timeStamp;
      const found = this.typedRow(rows, index);
      focus(found);
      if (found || event.key === " ") event.preventDefault();
      return;
    }
    switch (event.key) {
      case "ArrowDown": focus(rows[index + 1]); break;
      case "ArrowUp": focus(rows[index - 1]); break;
      case "Home": focus(rows[0]); break;
      case "End": focus(rows.at(-1)); break;
      case "ArrowRight":
        if (row.expandable && !row.expanded) this.toggle(row);
        else if (row.expanded) focus(rows[index + 1]);
        break;
      case "ArrowLeft":
        if (row.expandable && row.expanded) this.toggle(row);
        else if (row.parent) focus(rows.find((other) => other.id === row.parent));
        break;
      case "Enter":
      case " ": this.choose(row); break;
      default: return;
    }
    this.typed = "";
    event.preventDefault();
  }
}
