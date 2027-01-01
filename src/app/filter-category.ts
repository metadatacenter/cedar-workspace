import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  computed,
  inject,
  input,
  linkedSignal,
  output,
  signal,
} from "@angular/core";
import { TranslatePipe } from "@ngx-translate/core";
import { type CategoryNode, findCategory, searchCategories } from "./category";
import { FilterDirectory } from "./filter-directory";
import { FilterFind } from "./filter-find";
import { type FilterOption, FilterOptions, toggled } from "./filter-options";
import { FilterTree, type TreeRow } from "./filter-tree";
import { I18n } from "./i18n";
import { type FilterValues, choiceLimit } from "./more-filters";
import { StatusRegion } from "./status-region";

type Categories = FilterValues["category"];

/** Chooses categories from their tree, and whether an artifact is to be in any of them or in all. */
@Component({
  selector: "cedar-filter-category",
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [FilterFind, FilterOptions, FilterTree, StatusRegion, TranslatePipe],
  template: `
    <cedar-filter-find [label]="'Categories.Find' | translate" [(text)]="text" />
    <cedar-status [text]="root() && !rows().length ? (empty() | translate) : ''" />
    @if (rows().length) {
      <cedar-filter-tree
        class="list"
        [label]="'MoreFilters.Names.category' | translate"
        [rows]="rows()"
        [chosen]="ids()"
        [multiple]="true"
        [full]="ids().length >= limit"
        (picked)="change({ ids: toggle($event) })"
        (toggle)="openOrClose($event)"
      />
    } @else if (problem()) {
      <p class="error" role="alert">{{ problem() }}</p>
    } @else {
      <p class="hint" [attr.aria-hidden]="root() ? true : null">
        {{ (root() ? empty() : "Common.Loading") | translate }}
      </p>
    }
    @if (ids().length > 1) {
      <hr class="rule" />
      <cedar-filter-options
        [label]="'MoreFilters.Names.category' | translate"
        [options]="matches()"
        [chosen]="[value()?.all ? 'all' : 'any']"
        (picked)="change({ all: $event === 'all' })"
      />
    }
  `,
  styleUrl: "./filter-body.scss",
})
export class FilterCategory {
  readonly limit = choiceLimit;
  readonly value = input<Categories>();
  readonly changed = output<Categories>();
  readonly text = signal("");
  readonly problem = signal("");
  readonly root = signal<CategoryNode | null>(null);
  private readonly i18n = inject(I18n);
  private readonly open = signal<ReadonlySet<string>>(new Set());
  /** What the person opened or closed in the search now typed. */
  private readonly openInSearch = linkedSignal<string, ReadonlyMap<string, boolean>>({
    source: () => this.text().trim(),
    computation: () => new Map(),
  });
  /** What is chosen, which holds a choice from the moment it is made. */
  private readonly held = linkedSignal(() => this.value());
  readonly ids = computed(() => this.held()?.ids ?? []);
  readonly empty = computed(() => (this.text().trim() ? "Categories.NoMatches" : "Categories.Empty"));
  readonly matches = computed((): FilterOption[] => {
    this.i18n.version();
    return [
      { value: "any", label: this.i18n.t("MoreFilters.InAny") },
      { value: "all", label: this.i18n.t("MoreFilters.InAll") },
    ];
  });
  private readonly search = computed(() => {
    this.i18n.version();
    const root = this.root();
    return root && searchCategories(root, this.text(), this.i18n.language);
  });
  readonly rows = computed((): TreeRow[] => {
    this.i18n.version();
    const root = this.root();
    if (!root) return [];
    const search = this.search();
    const order = new Intl.Collator(this.i18n.language, { numeric: true, sensitivity: "base" });
    const rows: TreeRow[] = [];
    // `within` is whether the categories lie in one the search finds, which holds all of them.
    const add = (children: CategoryNode[], level: number, parent: string, within: boolean) => {
      const visible = children
        .filter((node) => within || search?.shown.has(node["@id"]))
        .sort((a, b) => order.compare(a["schema:name"], b["schema:name"]));
      visible.forEach((node, index) => {
        const id = node["@id"];
        const all = within || !!search?.matches.has(id);
        const holdsMatch = node.children.some((child) => search?.shown.has(child["@id"]));
        const expandable = all ? node.children.length > 0 : holdsMatch;
        const expanded = expandable && (search ? (this.openInSearch().get(id) ?? holdsMatch) : this.open().has(id));
        rows.push({
          id, level, parent, expandable, expanded,
          name: node["schema:name"],
          position: index + 1,
          siblings: visible.length,
        });
        if (expanded) add(node.children, level + 1, id, all);
      });
    };
    add(root.children, 1, "", !search);
    return rows;
  });

  constructor() {
    const reading = new AbortController();
    inject(DestroyRef).onDestroy(() => reading.abort());
    inject(FilterDirectory)
      .categoryTree(reading.signal)
      .then((root) => {
        this.root.set(root);
        // The categories above those chosen are opened, so that every one chosen is in the tree.
        this.openAbove(this.ids());
      })
      .catch((e: unknown) => {
        if (!reading.signal.aborted) this.problem.set(e instanceof Error ? e.message : String(e));
      });
  }
  /** The chosen categories with one added or taken out. One found by a search stays in sight after it. */
  readonly toggle = (id: string) => {
    this.openAbove([id]);
    return toggled(this.ids(), id);
  };
  private openAbove(ids: readonly string[]) {
    const root = this.root();
    const above = root ? ids.flatMap((id) => findCategory(root, id)?.path.slice(1, -1) ?? []) : [];
    this.open.update((open) => new Set([...open, ...above.map((node) => node["@id"])]));
  }
  change(part: Partial<Categories>) {
    const categories = { ids: [], all: false, ...this.held(), ...part };
    this.held.set(categories);
    this.changed.emit(categories);
  }
  openOrClose({ id, expanded }: TreeRow) {
    if (this.search()) this.openInSearch.update((open) => new Map(open).set(id, !expanded));
    else this.open.update((open) => new Set(toggled([...open], id)));
  }
}
