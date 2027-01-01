import {
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  Injector,
  afterNextRender,
  computed,
  inject,
  input,
  output,
  signal,
} from "@angular/core";
import { Icon } from "./icon";

/** A row of a tree, in the order it is drawn. */
export interface TreeRow {
  id: string;
  name: string;
  icon?: string;
  /** How deep the row stands, from 1. */
  level: number;
  position: number;
  siblings: number;
  parent: string;
  expandable: boolean;
  expanded: boolean;
}

/**
 * A tree to choose from, each row with a checkbox, or a radio button where one choice excludes the
 * rest. It is one Tab stop, and the arrow keys move through it as in the tree of categories.
 */
@Component({
  selector: "cedar-filter-tree",
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [Icon],
  template: `
    <div role="tree" [attr.aria-label]="label()" [attr.aria-multiselectable]="multiple()">
      @for (row of rows(); track row.id) {
        <div
          class="row"
          role="treeitem"
          [class.off]="off(row.id)"
          [attr.data-row]="row.id"
          [attr.aria-level]="row.level"
          [attr.aria-posinset]="row.position"
          [attr.aria-setsize]="row.siblings"
          [attr.aria-expanded]="row.expandable ? row.expanded : null"
          [attr.aria-selected]="chosen().includes(row.id)"
          [attr.aria-disabled]="off(row.id) ? true : null"
          [attr.tabindex]="row.id === stop() ? 0 : -1"
          [style.--level]="row.level - 1"
        >
          <span class="toggle">
            @if (row.expandable) {
              <cedar-icon [name]="row.expanded ? 'chevron-down' : 'chevron-right'" size="small" />
            }
          </span>
          @if (row.icon) {
            <cedar-icon [name]="row.icon" />
          }
          <span class="name">{{ row.name }}</span>
          <input
            [type]="multiple() ? 'checkbox' : 'radio'"
            autocomplete="off"
            spellcheck="false"
            tabindex="-1"
            aria-hidden="true"
            [checked]="chosen().includes(row.id)"
            [disabled]="off(row.id)"
          />
        </div>
      }
    </div>
  `,
  styleUrls: ["./filter-body.scss", "./filter-row.scss", "./filter-tree.scss"],
  host: { class: "tree list", "(keydown)": "key($event)", "(click)": "click($event)" },
})
export class FilterTree {
  readonly label = input.required<string>();
  readonly rows = input.required<readonly TreeRow[]>();
  readonly chosen = input.required<readonly string[]>();
  readonly multiple = input(false);
  readonly full = input(false);
  readonly picked = output<string>();
  readonly toggle = output<TreeRow>();
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly injector = inject(Injector);
  private readonly active = signal("");
  /** The row Tab reaches: the one last moved to, or else the first chosen, or else the first. */
  readonly stop = computed(() => {
    const ids = this.rows().map(({ id }) => id);
    return [this.active(), ...this.chosen()].find((id) => ids.includes(id)) ?? ids[0] ?? "";
  });
  off(id: string) {
    return this.full() && !this.chosen().includes(id);
  }
  private choose(row: TreeRow) {
    this.active.set(row.id);
    if (!this.off(row.id)) this.picked.emit(row.id);
  }
  private focus(row: TreeRow | undefined) {
    if (!row) return;
    this.active.set(row.id);
    afterNextRender(() => this.item(row.id)?.focus(), { injector: this.injector });
  }
  private item(id: string) {
    return [...this.host.nativeElement.querySelectorAll<HTMLElement>("[role=treeitem]")].find(
      (item) => item.dataset["row"] === id,
    );
  }
  click(event: MouseEvent) {
    const target = event.target;
    if (!(target instanceof Element)) return;
    const id = target.closest<HTMLElement>("[role=treeitem]")?.dataset["row"];
    const row = this.rows().find((row) => row.id === id);
    if (!row) return;
    this.active.set(row.id);
    if (row.expandable && target.closest(".toggle")) this.toggle.emit(row);
    else this.choose(row);
  }
  key(event: KeyboardEvent) {
    if (event.altKey || event.ctrlKey || event.metaKey) return;
    const rows = this.rows();
    const index = rows.findIndex((row) => row.id === this.stop());
    const row = rows[index];
    if (!row) return;
    switch (event.key) {
      case "ArrowDown": this.focus(rows[index + 1]); break;
      case "ArrowUp": this.focus(rows[index - 1]); break;
      case "Home": this.focus(rows[0]); break;
      case "End": this.focus(rows.at(-1)); break;
      case "ArrowRight":
        if (row.expandable && !row.expanded) this.toggle.emit(row);
        else if (row.expanded) this.focus(rows[index + 1]);
        break;
      case "ArrowLeft":
        if (row.expandable && row.expanded) this.toggle.emit(row);
        else this.focus(rows.find((other) => other.id === row.parent));
        break;
      case "Enter":
      case " ": this.choose(row); break;
      default: return;
    }
    event.preventDefault();
  }
}
