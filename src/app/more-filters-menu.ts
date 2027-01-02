import { ChangeDetectionStrategy, Component, ElementRef, afterNextRender, computed, inject, input, model, output, signal } from "@angular/core";
import { TranslatePipe } from "@ngx-translate/core";
import { FilterFind } from "./filter-find";
import { folded } from "./folded";
import { I18n } from "./i18n";
import { Icon } from "./icon";
import {
  type FilterGroup,
  type MoreFilterId,
  type MoreFilters,
  filterGroups,
  moreFilters,
  unavailable,
} from "./more-filters";
import type { ResourceType } from "./resource";
import { StatusRegion } from "./status-region";

interface MenuRow {
  id: MoreFilterId;
  name: string;
  icon: string;
  /** Why the filter cannot be set, or nothing when it can. */
  reason: string;
}
interface MenuGroup {
  id: FilterGroup;
  rows: MenuRow[];
}

/** The filters a person can add, in their groups, and the box that finds one by name. */
@Component({
  selector: "cedar-more-filters-menu",
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [FilterFind, Icon, StatusRegion, TranslatePipe],
  template: `
    <cedar-filter-find [label]="'MoreFilters.Find' | translate" [(text)]="text" />
    <cedar-status [text]="groups().length ? '' : ('MoreFilters.NoMatches' | translate)" />
    <div class="groups" [class.two]="columns()">
      @for (group of groups(); track group.id) {
        <div role="group" [class]="'group ' + group.id" [attr.aria-labelledby]="'more-filters-' + group.id">
          <div class="heading" [id]="'more-filters-' + group.id">{{ "MoreFilters.Groups." + group.id | translate }}</div>
          @for (row of group.rows; track row.id) {
            <button
              type="button"
              class="row"
              [attr.data-filter]="row.id"
              [attr.aria-disabled]="row.reason ? true : null"
              (click)="row.reason || chosen.emit(row.id)"
            >
              <cedar-icon [name]="row.icon" />
              <span class="name">{{ row.name }}</span>
              @if (row.reason) {
                <span class="reason">{{ row.reason }}</span>
              }
            </button>
          }
        </div>
      } @empty {
        <p class="hint" aria-hidden="true">{{ "MoreFilters.NoMatches" | translate }}</p>
      }
      @if (!text().trim()) {
        <button type="button" class="row all" [attr.aria-expanded]="wide()" (click)="wide.set(!wide())">
          <span class="name">
            {{ (wide() ? "MoreFilters.ShowFewer" : "MoreFilters.ShowAll") | translate: { filters } }}
          </span>
          <cedar-icon [name]="wide() ? 'chevron-up' : 'chevron-right'" size="small" />
        </button>
      }
    </div>
  `,
  styleUrl: "./more-filters-menu.scss",
  host: { "(keydown)": "key($event)" },
})
export class MoreFiltersMenu {
  readonly filters = moreFilters.length;
  /** The filters set, which say what can be added to them. */
  readonly set = input.required<MoreFilters>();
  readonly types = input.required<readonly ResourceType[]>();
  /** Whether the page lists the community folders, which take few filters. */
  readonly community = input(false);
  /** Whether every filter is listed, rather than the first of them. */
  readonly wide = model(false);
  readonly chosen = output<MoreFilterId>();
  /** Said once the choices are drawn, which is when one can take focus. */
  readonly drawn = output<void>();
  readonly text = signal("");
  private readonly i18n = inject(I18n);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  constructor() {
    afterNextRender(() => this.drawn.emit());
  }
  readonly columns = computed(() => this.wide() && !this.text().trim());

  readonly groups = computed((): MenuGroup[] => {
    this.i18n.version();
    const language = this.i18n.language;
    const sought = folded(this.text().trim(), language);
    const rows = moreFilters
      .filter(({ first }) => first || this.wide() || sought)
      .map((filter) => ({ ...filter, name: this.i18n.t("MoreFilters.Names." + filter.id) }))
      .filter(({ id, name }) =>
        folded(name, language).includes(sought) ||
        ((id === "owner" || id === "creator") &&
          folded(this.i18n.t("MoreFilters.Aliases." + id), language).includes(sought)),
      )
      .map(({ id, group, icon, name }) => ({ id, group, icon, name, reason: this.reason(id) }));
    return filterGroups
      .map((id) => ({ id, rows: rows.filter(({ group }) => group === id) }))
      .filter((group) => group.rows.length);
  });
  private reason(id: MoreFilterId): string {
    const why = unavailable(id, this.set(), this.types(), this.community());
    if (!why) return "";
    return "place" in why
      ? this.i18n.t("MoreFilters.NotInCommunity")
      : this.i18n.t("MoreFilters.NotWith", { filter: this.i18n.t("MoreFilters.Names." + why.filter) });
  }
  /** The arrow keys move between the box and the rows, and Enter in the box takes the first filter found. */
  key(event: KeyboardEvent) {
    const typing = event.target instanceof HTMLInputElement;
    if (event.key === "ArrowDown") this.step(event, 1);
    else if (event.key === "ArrowUp") this.step(event, -1);
    else if (typing && event.key === "Enter" && !event.isComposing) this.first(event);
    else if (!typing && (event.key === "Home" || event.key === "End")) {
      event.preventDefault();
      this.buttons().at(event.key === "Home" ? 0 : -1)?.focus();
    }
  }
  private first(event: Event) {
    event.preventDefault();
    if (!this.text().trim()) return;
    const row = this.groups().flatMap(({ rows }) => rows).find(({ reason }) => !reason);
    if (row) this.chosen.emit(row.id);
  }
  private buttons() {
    return [...this.host.nativeElement.querySelectorAll<HTMLElement>("button")];
  }
  /** Move to the next row or the one before. The box comes before the first. */
  private step(event: Event, by: 1 | -1) {
    event.preventDefault();
    const buttons = this.buttons();
    const next = buttons.findIndex((button) => button === document.activeElement) + by;
    if (next < 0) this.host.nativeElement.querySelector("input")?.focus();
    else buttons[next]?.focus();
  }
}
