import { ChangeDetectionStrategy, Component, afterNextRender, computed, inject, input, linkedSignal, output, signal } from "@angular/core";
import { TranslatePipe } from "@ngx-translate/core";
import { FilterAnswers } from "./filter-answers";
import { FilterBounds } from "./filter-bounds";
import { FilterCategory } from "./filter-category";
import { FilterDirectory } from "./filter-directory";
import { FilterFind } from "./filter-find";
import { FilterFolder } from "./filter-folder";
import { type FilterOption, FilterOptions, toggled } from "./filter-options";
import { FilterPeople } from "./filter-people";
import { FilterResults } from "./filter-results";
import { FilterYesNo } from "./filter-yes-no";
import { I18n } from "./i18n";
import {
  type FilterValues,
  type MoreFilterId,
  type MoreFilters,
  choiceLimit,
  datatypeFamilyNames,
  filterProblem,
  wrongBounds,
  openViewStates,
  ruleKinds,
  searchFields,
  sourceSystems,
  statuses,
} from "./more-filters";

/** The filters that take any of a fixed list of values, in the order their rows stand. */
const fixedLists = {
  searchIn: searchFields,
  datatype: datatypeFamilyNames,
  source: sourceSystems,
  rule: ruleKinds,
} as const;

/** What one filter's popover holds above its footer: the filter being set, and how it is chosen. */
@Component({
  selector: "cedar-more-filter-body",
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    FilterAnswers, FilterBounds, FilterCategory, FilterFind, FilterFolder, FilterOptions, FilterPeople,
    FilterResults, FilterYesNo, TranslatePipe,
  ],
  templateUrl: "./more-filter-body.html",
  styleUrl: "./filter-body.scss",
})
export class MoreFilterBody {
  readonly limit = choiceLimit;
  readonly filter = input.required<MoreFilterId>();
  /** The filters as the popover has them so far, and as they are set. */
  readonly draft = input.required<MoreFilters>();
  readonly set = input.required<MoreFilters>();
  readonly changed = output<MoreFilters>();
  readonly apply = output<void>();
  /** Said once the choices are drawn, which is when one can take focus. */
  readonly drawn = output<void>();
  readonly directory = inject(FilterDirectory);
  private readonly i18n = inject(I18n);
  /** What the find box of a vocabulary or a template holds. */
  readonly text = signal("");
  /** What is chosen, which holds a choice from the moment it is made. */
  private readonly held = linkedSignal(() => this.draft());
  readonly label = computed(() => {
    this.i18n.version();
    return this.i18n.t("MoreFilters.Names." + this.filter());
  });
  readonly problem = computed(() => filterProblem(this.filter(), this.draft()[this.filter()]));
  /** The boxes of a filter with two bounds that its problem is in. */
  readonly wrong = computed(() => {
    const filter = this.filter();
    const bounds = filter === "versions" || filter === "answerCount" ? this.draft()[filter] : undefined;
    return bounds && this.problem() ? wrongBounds(filter as "versions" | "answerCount", bounds) : [];
  });
  private readonly named = (keys: readonly string[], prefix: string): FilterOption[] =>
    keys.map((value) => ({ value, label: this.i18n.t(prefix + value) }));
  readonly options = computed(() => {
    this.i18n.version();
    return {
      status: this.named(statuses, "Status."),
      openView: [
        { value: "true", label: this.i18n.t("MoreFilters.Enabled") },
        { value: "false", label: this.i18n.t("MoreFilters.NotEnabled") },
      ],
      searchIn: this.named(searchFields, "MoreFilters.SearchFields."),
      datatype: this.named(datatypeFamilyNames, "Dashboard.ValueConstraintType."),
      source: this.named(sourceSystems, "MoreFilters.Sources."),
      rule: this.named(ruleKinds, "MoreFilters.Rules."),
    };
  });
  constructor() {
    afterNextRender(() => this.drawn.emit());
  }
  readonly one = (value: string | undefined) => (value === undefined ? [] : [value]);

  edit<K extends MoreFilterId>(id: K, value: FilterValues[K] | undefined) {
    this.change({ ...this.held(), [id]: value });
  }
  private change(filters: MoreFilters) {
    this.held.set(filters);
    this.changed.emit(filters);
  }
  /** Choose the value of a fixed list that a row names. */
  choose(id: "status" | "openView", value: string) {
    if (id === "status") this.edit(id, statuses.find((known) => known === value));
    else this.edit(id, openViewStates.find((known) => known === value));
  }
  /** Add or take out the value of a fixed list that a row names. */
  toggle(id: keyof typeof fixedLists, value: string) {
    const chosen = toggled<string>(this.held()[id] ?? [], value);
    this.change({ ...this.held(), [id]: fixedLists[id].filter((known) => chosen.includes(known)) });
  }
  toggleVocabulary(value: string) {
    this.edit("vocabulary", toggled(this.held().vocabulary ?? [], value));
  }
}
