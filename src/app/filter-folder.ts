import { ChangeDetectionStrategy, Component, DestroyRef, computed, inject, input, output, signal } from "@angular/core";
import { TranslatePipe } from "@ngx-translate/core";
import { FilterDirectory, type FolderNode } from "./filter-directory";
import { FilterFind } from "./filter-find";
import type { FilterOption } from "./filter-options";
import { FilterResults } from "./filter-results";
import { FilterTree, type TreeRow } from "./filter-tree";
import { readRefusal } from "./read-refusal";
import { resourceSelector } from "./resource-address";
import { I18n } from "./i18n";

/** Chooses one folder from a tree that begins at Home, or by name from every folder the user can open. */
@Component({
  selector: "cedar-filter-folder",
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [FilterFind, FilterResults, FilterTree, TranslatePipe],
  template: `
    <cedar-filter-find [label]="'MoreFilters.FindFolder' | translate" [(text)]="text" />
    @if (text().trim()) {
      <cedar-filter-results
        class="list"
        [label]="'MoreFilters.Names.folder' | translate"
        [none]="'MoreFilters.NoFolders' | translate"
        [text]="text()"
        [find]="directory.findFolders"
        [chosen]="chosen()"
        [named]="named"
        (picked)="changed.emit($event)"
      />
    } @else {
      <cedar-filter-tree
        class="list"
        [label]="'MoreFilters.Names.folder' | translate"
        [rows]="rows()"
        [chosen]="chosen()"
        (picked)="changed.emit($event)"
        (toggle)="openOrClose($event)"
      />
      @if (problem()) {
        <p class="error" role="alert">{{ problem() }}</p>
      }
    }
    <p class="hint">{{ "MoreFilters.FolderHint" | translate }}</p>
  `,
  styleUrl: "./filter-body.scss",
})
export class FilterFolder {
  readonly value = input<string>();
  readonly changed = output<string>();
  readonly directory = inject(FilterDirectory);
  private readonly i18n = inject(I18n);
  readonly text = signal("");
  readonly problem = signal("");
  readonly chosen = computed(() => {
    const value = this.value();
    return value === undefined ? [] : [value];
  });
  readonly named = (value: string): FilterOption => {
    const label = this.directory.name("folder", value);
    return { value, label, icon: this.directory.folderIcon(value) };
  };
  /** Where the tree begins: Home, and the top of the path to a folder chosen outside it. */
  private readonly roots = signal<readonly FolderNode[]>([]);
  private readonly children = signal<ReadonlyMap<string, readonly FolderNode[]>>(new Map());
  private readonly open = signal<ReadonlySet<string>>(new Set());
  private readonly reading = new AbortController();
  readonly rows = computed((): TreeRow[] => {
    this.i18n.version();
    const rows: TreeRow[] = [];
    const add = (folders: readonly FolderNode[], level: number, parent: string) =>
      folders.forEach(({ id, name }, index) => {
        const inside = this.children().get(id);
        const expanded = this.open().has(id) && !!inside?.length;
        rows.push({
          id, level, parent, expanded,
          name: id === this.directory.homeFolder ? this.i18n.t("Common.Home") : name,
          icon: this.directory.folderIcon(id),
          position: index + 1,
          siblings: folders.length,
          // A folder may hold others until it has been read.
          expandable: inside === undefined || inside.length > 0,
        });
        if (expanded) add(inside, level + 1, id);
      });
    add(this.roots(), 1, "");
    return rows;
  });

  constructor() {
    inject(DestroyRef).onDestroy(() => this.reading.abort());
    void this.begin();
  }
  private async begin() {
    const home = { id: this.directory.homeFolder, name: this.i18n.t("Common.Home") };
    this.roots.set([home]);
    // The input is set once the component is created.
    await Promise.resolve();
    const opened = [home.id];
    const value = this.value();
    if (value !== undefined && value !== home.id) {
      const path = await this.pathTo(value);
      const ids = path.map(({ id }) => id);
      const start = ids.indexOf(home.id);
      const top = path[0];
      if (start >= 0) opened.push(...ids.slice(start + 1, -1));
      else if (top) {
        this.roots.set([home, top]);
        opened.push(...ids.slice(0, -1));
      }
    }
    await Promise.all(opened.map((id) => this.show(id)));
  }
  /** The folders from the first a person may open down to one of them. */
  private async pathTo(id: string): Promise<FolderNode[]> {
    try {
      const folder = await this.directory.folder(id, this.reading.signal);
      const path = (folder.pathInfo ?? []).filter((above) => above.activeUserCanRead !== false);
      const nodes = path.map((above) => this.directory.folderNode(above));
      return nodes.some((node) => node.id === resourceSelector(folder["@id"]))
        ? nodes
        : [...nodes, this.directory.folderNode(folder)];
    } catch (e) {
      this.fail(e);
      return [];
    }
  }
  private fail(e: unknown) {
    if (!this.reading.signal.aborted) this.problem.set(readRefusal(e, this.i18n, "Errors.FolderAccessDenied"));
  }
  private async show(id: string) {
    this.open.update((open) => new Set(open).add(id));
    if (this.children().has(id)) return;
    try {
      const inside = await this.directory.subfolders(id, this.reading.signal);
      this.children.update((children) => new Map(children).set(id, inside));
    } catch (e) {
      this.open.update((open) => new Set([...open].filter((other) => other !== id)));
      this.fail(e);
    }
  }
  openOrClose({ id, expanded }: TreeRow) {
    this.problem.set("");
    if (expanded) this.open.update((open) => new Set([...open].filter((other) => other !== id)));
    else void this.show(id);
  }
}
