import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  ElementRef,
  HostListener,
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
import { type DateRange, rangeBounds, rangeProblem } from "./date-range";
import { FilterChip } from "./filter-chip";
import { FilterDates } from "./filter-dates";
import { FilterText } from "./filter-text";
import {
  ListingFilters,
  dateBounds,
  emptyFilters,
  modifiedRange,
  resourceTypes,
} from "./listing-filters";
import { Icon } from "./icon";
import { I18n } from "./i18n";
import { focusLeaves } from "./menu-focus";
import { MoreFilterBody } from "./more-filter-body";
import {
  type ListingPlace,
  type MoreFilterId,
  changeInPlace,
  filterProblem,
  filtersInPlace,
  moreFilters,
  setFilters,
  settled,
  withFilter,
} from "./more-filters";
import { MoreFiltersMenu } from "./more-filters-menu";
import { RangeText } from "./range-text";
import { type ResourceType, resourceIcon } from "./resource";

/** What a chip opens: one of the two standing filters, the menu of the others, or one of those. */
type FilterKind = "type" | "date" | "more" | MoreFilterId;
const isMoreFilter = (kind: FilterKind | null): kind is MoreFilterId =>
  moreFilters.some(({ id }) => id === kind);
/** The width of each popover, in pixels, as the design draws it. One without a width here takes its own. */
export const popoverWidths: Partial<Record<FilterKind, number>> = {
  owner: 320, category: 360, status: 300, folder: 340, creator: 320, versions: 320, openView: 320, searchIn: 300,
  answer: 340, answerCount: 320, vocabulary: 320, datatype: 300, source: 300, rule: 320, template: 340, field: 340,
  yesNo: 360,
};
const withoutDates = (filters: ListingFilters): ListingFilters => ({
  ...filters,
  modified: undefined,
  after: undefined,
  before: undefined,
});

@Component({
  selector: "cedar-resource-filters",
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [FilterChip, FilterDates, Icon, MoreFilterBody, MoreFiltersMenu, TranslatePipe],
  templateUrl: "./resource-filters.html",
  styleUrl: "./resource-filters.scss",
})
export class ResourceFilters {
  private static nextId = 0;
  readonly id = `resource-filters-${ResourceFilters.nextId++}`;
  readonly value = input.required<ListingFilters>();
  /** Where the listing is, which some filters depend on. */
  readonly place = input<ListingPlace>({});
  /** Whether the server takes a request for the listing with these filters, whose length it bounds. */
  readonly fits = input<(filters: ListingFilters) => boolean>(() => true);
  readonly filtersChange = output<ListingFilters>();
  readonly version = input("all");
  readonly versionChange = output<string>();
  readonly open = signal<FilterKind | null>(null);
  readonly types = resourceTypes;
  readonly resourceIcon = resourceIcon;
  readonly draft = signal<ListingFilters>(emptyFilters());
  /** Whether the menu lists every filter. It stays so while the page is open. */
  readonly wide = signal(false);
  private host = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly injector = inject(Injector);
  private readonly i18n = inject(I18n);
  private readonly range = inject(RangeText);
  readonly text = inject(FilterText);

  /** The filters of the menu that the listing shows, the folder it is in among them. */
  readonly shown = computed(() => filtersInPlace(this.value().more, this.place()));
  /** A filter just applied, whose chip stays until the address names the filter. */
  private readonly arriving = linkedSignal<ListingFilters, MoreFilterId | null>({
    source: this.value,
    computation: () => null,
  });
  /** The filter to open once a template is chosen, for the one that needs a template first. */
  private readonly next = signal<MoreFilterId | null>(null);
  /** The chips after the version: the filters set, and the one being set for the first time. */
  readonly chips = computed(() => {
    this.i18n.version();
    const shown = this.shown();
    const set = setFilters(shown);
    const open = this.open();
    const added = isMoreFilter(open) ? open : this.arriving();
    return [
      ...set.map((id) => ({ id, name: this.text.name(id), text: this.text.chip(id, shown), active: true })),
      ...(added && !set.includes(added)
        ? [{ id: added, name: this.text.name(added), text: this.text.name(added), active: false }]
        : []),
    ];
  });
  /** The open filter of the menu, if one is. */
  readonly more = computed(() => {
    const open = this.open();
    return isMoreFilter(open) ? open : null;
  });
  readonly bodyFilters = computed(() => moreFilters.filter(({ id }) => id === this.more()));
  readonly any = computed(
    () => this.value().types.length > 0 || !!this.value().modified || setFilters(this.shown()).length > 0,
  );
  /** Whether the Template filter is set, beside which the Type filter takes instances alone. */
  readonly withTemplate = computed(() => this.shown().template !== undefined);
  templateFilter() {
    return this.text.name("template");
  }

  /** Fits the popover again as its choices change, such as when a search brings more of them. */
  private readonly contents = new MutationObserver(() => this.fitPopover());
  /** Whether the page had made room for the popover that the open one took the place of. */
  private roomMade = false;

  constructor() {
    inject(DestroyRef).onDestroy(() => this.contents.disconnect());
    effect(() => {
      const shown = this.shown();
      untracked(() => this.text.want(shown));
    });
    // The template's own choice has to be in the address before the filter that depends on it opens.
    effect(() => {
      const next = this.next();
      if (next && this.shown().template !== undefined)
        untracked(() => {
          this.next.set(null);
          this.toggle(next);
        });
    });
    // A name that arrives for a chip moves the chips after it, and a popover stays under its own. The
    // menu of every filter is wider than the first ten's, and stays inside the listing all the same.
    effect(() => {
      this.chips();
      this.wide();
      if (this.open()) afterNextRender(() => this.fitPopover(), { injector: this.injector });
    });
  }

  private readonly typeLabelValue = computed<string>(() => {
    this.i18n.version();
    return (
      this.types
        .filter((type) => this.value().types.includes(type.value))
        .map((type) => this.i18n.t(type.label))
        .join(", ") || this.i18n.t("Common.Type")
    );
  });
  private readonly dateLabelValue = computed<string>(() => {
    this.i18n.version();
    return this.range.text(modifiedRange(this.value())) || this.i18n.t("Filters.LastModified");
  });
  /** What keeps the open popover from being applied, as a translation key, or nothing. */
  readonly problem = computed<string>(() => {
    const open = this.open();
    const draft = this.draft();
    if (open === "date") return rangeProblem(draft);
    if (!isMoreFilter(open)) return "";
    return filterProblem(open, draft.more[open]) || (this.fits()(this.changed(draft)) ? "" : "MoreFilters.Problem.TooLong");
  });
  get typeLabel(): string {
    return this.typeLabelValue();
  }
  get dateLabel(): string {
    return this.dateLabelValue();
  }
  /** The range the Last modified popover holds. */
  readonly draftRange = computed<DateRange | undefined>(() => {
    const { modified, after, before } = this.draft();
    return modified || after || before ? { preset: modified ?? "custom", after, before } : undefined;
  });
  editRange({ preset, after, before }: DateRange) {
    this.draft.update((draft) => ({ ...draft, modified: preset, after, before }));
  }
  editMore(more: ListingFilters["more"]) {
    this.draft.update((draft) => ({ ...draft, more }));
  }
  width(kind: FilterKind | null) {
    return (kind && popoverWidths[kind]) ?? null;
  }
  private chip(kind: FilterKind) {
    return this.host.nativeElement.querySelector<HTMLButtonElement>(`[data-chip="${kind}"] button`) ?? undefined;
  }
  /** Open the filter a row of the menu names, and the template's first when the filter needs one. */
  choose(id: MoreFilterId) {
    if (id === "yesNo" && this.shown().template === undefined) {
      this.toggle("template");
      this.next.set(id);
    } else this.toggle(id);
  }
  /** The filters as a popover opens with them. */
  private opened(): ListingFilters {
    const value = this.value();
    const more = { ...this.shown() };
    if (more.created) more.created = { ...more.created, ...rangeBounds(more.created) };
    // The last answer is the one being typed.
    if (more.answer) more.answer = { ...more.answer, answers: [...more.answer.answers, ""] };
    return { ...value, types: [...value.types], ...dateBounds(value), more };
  }
  toggle(kind: FilterKind) {
    if (this.open() === kind) {
      this.close();
      return;
    }
    this.next.set(null);
    this.arriving.set(null);
    this.draft.set(this.opened());
    // Opened straight from another, as from the menu, a popover may have the room the page made for that
    // one. The page keeps only as much of it as this one needs.
    const anchor = this.popover()?.parentElement;
    this.roomMade = !!anchor?.style.bottom;
    anchor?.style.removeProperty("bottom");
    this.open.set(kind);
    // The popover is in the page only once Angular has drawn it; a timer can fire before that,
    // leaving the popover at its fallback height and unfocused.
    afterNextRender(() => this.begin(), { injector: this.injector });
  }
  /**
   * Fit the popover and move focus into it, once it is drawn and again once its choices are. Those of
   * More filters are a part of the page loaded when first used, and the popover holds focus until then.
   */
  begin() {
    const popup = this.popover();
    if (!popup) return;
    this.fitPopover();
    this.contents.observe(popup, { childList: true, subtree: true });
    const choices = popup.querySelector(".more-body") ?? popup;
    if (choices.contains(document.activeElement)) return;
    const first =
      choices.querySelector<HTMLElement>("[data-first]:enabled") ??
      this.stops().find((control) => choices.contains(control)) ??
      popup;
    first.focus();
  }
  private popover() {
    return this.host.nativeElement.querySelector<HTMLElement>('[role="dialog"]');
  }
  /** In a window of another size, where the popover stands decides again whether the page makes room for it. */
  @HostListener("window:resize")
  refitPopover() {
    this.roomMade = false;
    this.fitPopover();
  }
  fitPopover() {
    const popup = this.popover();
    const anchor = popup?.parentElement;
    if (!popup || !anchor) return;
    this.placePopover(popup);
    const gap =
      parseFloat(getComputedStyle(popup).getPropertyValue("--cedar-space-2")) ||
      8;
    const height = window.innerHeight;
    const top = () => popup.getBoundingClientRect().top;
    const allow = (room: number) => popup.style.setProperty("--filter-available-height", `${Math.ceil(room)}px`);
    // Opened low in a short window, as on a phone or at 200% zoom, the popover can have a few pixels
    // below its chip. The page then scrolls up as far as the popover needs, and the chip stays in view.
    // It stays where it is in a window too short for both, as one is for a moment while it is captured.
    const chip = this.chip(this.open() ?? "type")?.getBoundingClientRect().top;
    const people = popup.classList.contains("people");
    const short = people && height <= 360;
    const room = short ? height - 2 * gap : chip === undefined ? 0 : height - (top() - chip) - 2 * gap;
    if (room > height / 4 && (short || this.roomMade || height - top() - gap < height / 2)) {
      allow(room);
      // The anchor's lower edge stays this far down until the popover closes. A page that ends with it
      // would otherwise move as typing leaves fewer choices.
      const reach = anchor.offsetTop + Math.max(anchor.offsetHeight, popup.offsetHeight + 2 * gap);
      anchor.style.bottom = `${this.host.nativeElement.offsetHeight - reach}px`;
      popup.scrollIntoView({ block: "nearest", inline: "nearest", behavior: "instant" });
    }
    // Where the page cannot scroll that far, the popover keeps at least a quarter of the window and
    // reaches past its bottom.
    const available = Math.max(height / 4, height - top() - gap);
    allow(short ? Math.min(room, available) : available);
    if (people) this.fitPeople(popup, gap);
    popup.querySelector<HTMLElement>(".all:focus")?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }
  /** Keep the field and matches together inside the scrolling body, above even a wrapped footer. */
  private fitPeople(popup: HTMLElement, gap: number) {
    const body = popup.querySelector<HTMLElement>(".more-body");
    const picker = body?.querySelector<HTMLElement>("cedar-group-picker:focus-within");
    if (!body || !picker) return;
    const options = picker.querySelector<HTMLElement>(".options");
    if (options) {
      const available = body.clientHeight - (picker.offsetHeight - options.offsetHeight) - gap;
      picker.style.setProperty("--filter-options-height", `min(50vh, ${Math.max(0, available)}px)`);
      options.querySelector('[role="option"][aria-selected="true"]')?.scrollIntoView({ block: "nearest" });
    }
    picker.scrollIntoView({ block: "nearest", inline: "nearest" });
  }
  /**
   * Put the popover of More filters, and of each filter it adds, under its own chip. It moves left
   * where it would pass the right edge of the toolbar. Those of the two standing filters stay at the
   * left of the row, beneath the standing controls, however many chips follow them.
   */
  private placePopover(popup: HTMLElement) {
    const open = this.open();
    const anchor = popup.parentElement;
    const row = this.host.nativeElement;
    if (!open || !anchor || !row.parentElement) return;
    const from = row.getBoundingClientRect();
    if (open === "type" || open === "date") {
      const standing = row.querySelector(".version-filter")?.getBoundingClientRect();
      if (standing) anchor.style.top = `${standing.bottom - from.top}px`;
      return;
    }
    const under = this.chip(open)?.closest("cedar-filter-chip")?.getBoundingClientRect();
    if (!under) return;
    const room = row.parentElement.getBoundingClientRect().right - from.left;
    anchor.style.top = `${under.bottom - from.top}px`;
    anchor.style.right = "auto";
    anchor.style.width = `${room}px`;
    popup.style.left = `${Math.max(0, Math.min(under.left - from.left, room - popup.getBoundingClientRect().width))}px`;
  }
  close(restore = true) {
    const open = this.open();
    this.next.set(null);
    this.open.set(null);
    this.contents.disconnect();
    if (!restore || !open) return;
    // The chip of a filter that was never set goes with its popover.
    const gone = isMoreFilter(open) && this.shown()[open] === undefined && this.arriving() !== open;
    this.chip(gone ? "more" : open)?.focus();
  }
  selectVersion(select: HTMLSelectElement) {
    this.close(false);
    this.versionChange.emit(select.value);
    // A choice taken shows in `version` by the next render. One refused, or still being asked about, does
    // not, and the control goes back to the version listed.
    afterNextRender(() => (select.value = this.version()), { injector: this.injector });
  }
  selectType(type: ResourceType) {
    this.draft.update((v) => ({
      ...v,
      types: v.types.includes(type)
        ? v.types.filter((t) => t !== type)
        : this.types
            .filter((t) => v.types.includes(t.value) || t.value === type)
            .map((t) => t.value),
    }));
  }
  /** The filters once the open one takes what its popover holds. */
  private changed(draft: ListingFilters): ListingFilters {
    const open = this.open();
    const value = this.value();
    if (open === "type") return { ...value, types: draft.types };
    if (open === "date")
      return {
        ...value,
        modified: draft.after || draft.before ? draft.modified : undefined,
        after: draft.after,
        before: draft.before,
      };
    if (!isMoreFilter(open)) return value;
    return { ...value, more: changeInPlace(value.more, this.place(), open, settled(open, draft.more[open])) };
  }
  apply() {
    if (this.problem()) return;
    const open = this.open();
    const draft = this.draft();
    const next = this.next();
    if (isMoreFilter(open)) {
      const chosen = settled(open, draft.more[open]) !== undefined;
      // A filter left empty that was never set changes nothing.
      if (!chosen && this.shown()[open] === undefined) return this.close();
      if (chosen) this.arriving.set(open);
    }
    this.filtersChange.emit(this.changed(draft));
    this.close();
    if (open === "template" && draft.more.template !== undefined) this.next.set(next);
  }
  clearDraft() {
    const open = this.open();
    this.draft.update((v) => {
      if (open === "type") return { ...v, types: [] };
      return isMoreFilter(open) ? { ...v, more: withFilter(v.more, open, undefined) } : withoutDates(v);
    });
  }
  clear(kind?: FilterKind) {
    // Clearing removes the button pressed, so focus goes to the chip of the filter it cleared, or
    // to the first chip when it cleared them all. A filter More filters added takes its chip with it.
    const added = isMoreFilter(kind ?? null);
    if (this.host.nativeElement.contains(document.activeElement)) this.chip(added ? "more" : (kind ?? "type"))?.focus();
    const value = this.value();
    this.filtersChange.emit(
      kind === "type"
        ? { ...value, types: [] }
        : kind === "date"
          ? withoutDates(value)
          : kind && isMoreFilter(kind)
            ? { ...value, more: changeInPlace(value.more, this.place(), kind, undefined) }
            : emptyFilters(),
    );
    this.close(false);
  }
  private popoverContainers(): Element[] {
    return [
      ...this.host.nativeElement.querySelectorAll(
        'cedar-filter-chip, [role="dialog"]',
      ),
    ];
  }
  @HostListener("document:click", ["$event"])
  outside(event: MouseEvent) {
    const target = event.target;
    if (
      this.open() &&
      // What a press inside the popover removed, such as the menu a filter was chosen from, was not outside it.
      !(
        target instanceof Node &&
        (!target.isConnected || this.popoverContainers().some((container) => container.contains(target)))
      )
    )
      this.close(false);
  }
  @HostListener("focusout", ["$event"])
  leave(event: FocusEvent) {
    if (this.open() && focusLeaves(event, ...this.popoverContainers()))
      this.close(false);
  }
  @HostListener("document:keydown", ["$event"])
  documentKey(event: KeyboardEvent) {
    if (
      this.open() &&
      event.key === "Escape" &&
      !document.querySelector("dialog[open]")
    ) {
      event.preventDefault();
      event.stopPropagation();
      this.close();
    }
  }
  /** The controls of the popover that Tab stops at, in order. */
  private stops(): HTMLElement[] {
    const controls = [...(this.popover()?.querySelectorAll<HTMLElement>("button, input, select, [tabindex]") ?? [])];
    const radios = controls.filter((control) => control instanceof HTMLInputElement && control.type === "radio") as HTMLInputElement[];
    return controls.filter((control) => {
      if (control.tabIndex < 0 || control.matches(":disabled")) return false;
      const radio = radios.find((other) => other === control);
      // Tab reaches a group of radio buttons at the one chosen.
      return !radio || radio.checked || !radios.some((other) => other.name === radio.name && other.checked);
    });
  }
  @HostListener("keydown", ["$event"])
  key(event: KeyboardEvent) {
    if (!this.open()) return;
    if (event.key === "Tab") {
      const controls = this.stops();
      const first = controls[0],
        last = controls[controls.length - 1];
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last?.focus();
      }
      if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first?.focus();
      }
    }
  }
}
