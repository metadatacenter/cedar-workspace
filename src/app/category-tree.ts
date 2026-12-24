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
  output,
  signal,
  untracked,
} from "@angular/core";
import { TranslatePipe } from "@ngx-translate/core";
import { CategoryNode, findCategory, isAttachable } from "./category";
import { I18n } from "./i18n";
import { Icon } from "./icon";

interface Row {
  id: string;
  name: string;
  level: number;
  position: number;
  siblings: number;
  parent: string;
  expandable: boolean;
  expanded: boolean;
  grouping: boolean;
}

/**
 * The independent category hierarchies beneath the internal root. It is one Tab stop, and the
 * arrow keys move through it as WAI-ARIA describes: Up and Down between the rows, Right to open
 * a category or enter it, and Left to close it or go to its parent. While a search is typed it
 * holds the categories that match and the ones above them.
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
            @if (row.grouping) {
              <span class="group-badge">{{ "Categories.GroupBadge" | translate }}</span>
            }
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
  readonly picked = output<string>();
  private readonly i18n = inject(I18n);
  private readonly injector = inject(Injector);
  private readonly host: ElementRef<HTMLElement> = inject(ElementRef);
  private readonly open = signal<ReadonlySet<string>>(new Set());
  private readonly active = signal("");

  constructor() {
    // The categories above the selected one are opened, so that it is always in the tree.
    effect(() => {
      const above = findCategory(this.root(), this.selected())?.path.slice(1, -1) ?? [];
      untracked(() => this.open.update((open) => new Set([...open, ...above.map((c) => c["@id"])])));
    });
  }

  readonly rows = computed((): Row[] => {
    this.i18n.version();
    const root = this.root();
    const query = this.query().trim().toLocaleLowerCase(this.i18n.language);
    const order = new Intl.Collator(this.i18n.language, { numeric: true, sensitivity: "base" });
    const shown = new Set<string>();
    if (query) {
      const holds = (node: CategoryNode): boolean => {
        let found = node["schema:name"].toLocaleLowerCase(this.i18n.language).includes(query);
        for (const child of node.children) if (holds(child)) found = true;
        if (found) shown.add(node["@id"]);
        return found;
      };
      let any = false;
      for (const top of root.children) if (holds(top)) any = true;
      if (!any) return [];
    }
    const rows: Row[] = [];
    const add = (siblings: CategoryNode[], level: number, parent: string) => {
      const visible = siblings
        .filter((node) => !query || shown.has(node["@id"]))
        .sort((a, b) => order.compare(a["schema:name"], b["schema:name"]));
      visible.forEach((node, index) => {
        const id = node["@id"];
        const expandable = query ? node.children.some((c) => shown.has(c["@id"])) : node.children.length > 0;
        const expanded = expandable && (!!query || this.open().has(id));
        rows.push({
          id,
          level,
          parent,
          expanded,
          name: node["schema:name"],
          position: index + 1,
          siblings: visible.length,
          expandable,
          grouping: !isAttachable(node),
        });
        if (expanded) add(node.children, level + 1, id);
      });
    };
    add(root.children, 1, "");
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
    this.open.update((open) => {
      const next = new Set(open);
      if (!next.delete(row.id)) next.add(row.id);
      return next;
    });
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
        () =>
          [...this.host.nativeElement.querySelectorAll<HTMLElement>("[role=treeitem]")]
            .find((item) => item.dataset["category"] === target.id)
            ?.focus(),
        { injector: this.injector },
      );
    };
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
        if (row.expandable && row.expanded && !this.query().trim()) this.toggle(row);
        else if (row.parent) focus(rows.find((other) => other.id === row.parent));
        break;
      case "Enter":
      case " ": this.choose(row); break;
      default: return;
    }
    event.preventDefault();
  }
}
