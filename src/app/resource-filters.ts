import {
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  HostListener,
  Injector,
  afterNextRender,
  computed,
  inject,
  input,
  output,
  signal,
} from "@angular/core";
import { FormsModule } from "@angular/forms";
import { TranslatePipe } from "@ngx-translate/core";
import { FilterChip } from "./filter-chip";
import {
  ListingFilters,
  DatePreset,
  dateBounds,
  emptyFilters,
  parseDate,
  resourceTypes,
} from "./listing-filters";
import { Icon } from "./icon";
import { I18n } from "./i18n";
import { focusLeaves } from "./menu-focus";
import { resourceIcon } from "./resource";

type FilterKind = "type" | "date";
/** The filters, in the order their chips stand. */
const filterKinds: FilterKind[] = ["type", "date"];
const withoutDates = (filters: ListingFilters): ListingFilters => ({
  ...filters,
  modified: undefined,
  after: undefined,
  before: undefined,
});

@Component({
  selector: "cedar-resource-filters",
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [FormsModule, FilterChip, Icon, TranslatePipe],
  templateUrl: "./resource-filters.html",
  styleUrl: "./resource-filters.scss",
})
export class ResourceFilters {
  private static nextId = 0;
  readonly id = `resource-filters-${ResourceFilters.nextId++}`;
  readonly value = input.required<ListingFilters>();
  readonly filtersChange = output<ListingFilters>();
  readonly version = input("all");
  readonly versionChange = output<string>();
  readonly open = signal<FilterKind | null>(null);
  readonly types = resourceTypes;
  readonly resourceIcon = resourceIcon;
  readonly draft = signal<ListingFilters>(emptyFilters());
  private host = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly injector = inject(Injector);
  private readonly i18n = inject(I18n);
  private trigger?: HTMLElement;
  private dateFormatter?: { key: string; format: Intl.DateTimeFormat };
  private formatDate(value: string): string {
    const locale = this.i18n.locale("en-GB");
    const timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone || "";
    const key = `${locale}|${timeZone}`;
    if (this.dateFormatter?.key !== key) {
      this.dateFormatter = {
        key,
        format: new Intl.DateTimeFormat(locale, {
          day: "numeric",
          month: "short",
          year: "numeric",
        }),
      };
    }
    return this.dateFormatter.format.format(parseDate(value)!);
  }
  private presetsCache?: {
    version: number;
    year: number;
    list: { value: DatePreset; label: string }[];
  };
  private presetList(): { value: DatePreset; label: string }[] {
    const version = this.i18n.version();
    const year = new Date().getFullYear();
    if (this.presetsCache?.version !== version || this.presetsCache.year !== year) {
      const t = this.i18n.t.bind(this.i18n);
      this.presetsCache = {
        version,
        year,
        list: [
          { value: "today", label: t("Filters.Presets.Today") },
          { value: "week", label: t("Filters.Presets.Week") },
          { value: "month", label: t("Filters.Presets.Month") },
          { value: "year", label: t("Filters.Presets.Year", { year }) },
          {
            value: "last-year",
            label: t("Filters.Presets.LastYear", { year: year - 1 }),
          },
          { value: "custom", label: t("Filters.Presets.Custom") },
        ],
      };
    }
    return this.presetsCache.list;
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
    const v = this.value();
    if (v.modified !== "custom")
      return (
        this.presetList().find((p) => p.value === v.modified)?.label ||
        this.i18n.t("Filters.LastModified")
      );
    if (v.after && v.before)
      return this.i18n.t("Filters.Range", {
        after: this.formatDate(v.after),
        before: this.formatDate(v.before),
      });
    return v.after
      ? this.i18n.t("Filters.From", { date: this.formatDate(v.after) })
      : v.before
        ? this.i18n.t("Filters.Through", { date: this.formatDate(v.before) })
        : this.i18n.t("Filters.LastModified");
  });
  private readonly rangeErrorValue = computed<string>(() => {
    this.i18n.version();
    const d = this.draft();
    if ((d.after && !parseDate(d.after)) || (d.before && !parseDate(d.before)))
      return this.i18n.t("Filters.InvalidDate");
    return d.after && d.before && d.after > d.before
      ? this.i18n.t("Filters.RangeOrder")
      : "";
  });
  get presets(): { value: DatePreset; label: string }[] {
    return this.presetList();
  }
  get typeLabel(): string {
    return this.typeLabelValue();
  }
  get dateLabel(): string {
    return this.dateLabelValue();
  }
  get rangeError(): string {
    return this.rangeErrorValue();
  }
  toggle(kind: FilterKind) {
    if (this.open() === kind) {
      this.close();
      return;
    }
    // Safari pointer activation need not focus the trigger. Restore to the actual chip.
    this.trigger = this.host.nativeElement
      .querySelectorAll("cedar-filter-chip")[filterKinds.indexOf(kind)]
      ?.querySelector<HTMLButtonElement>("button") ?? undefined;
    const value = this.value();
    this.draft.set({ ...value, types: [...value.types], ...dateBounds(value) });
    this.open.set(kind);
    // The popover is in the page only once Angular has drawn it; a timer can fire before that,
    // leaving the popover at its fallback height and unfocused.
    afterNextRender(
      () => {
        this.fitPopover();
        this.host.nativeElement
          .querySelector<HTMLElement>(
            '[role="dialog"] button, [role="dialog"] input',
          )
          ?.focus();
      },
      { injector: this.injector },
    );
  }
  @HostListener("window:resize")
  fitPopover() {
    const popup =
      this.host.nativeElement.querySelector<HTMLElement>('[role="dialog"]');
    if (!popup) return;
    const gap =
      parseFloat(getComputedStyle(popup).getPropertyValue("--cedar-space-2")) ||
      8;
    // Opened near the bottom of a short window, as at 200% zoom, the room below can be a few pixels.
    // The popover keeps at least a quarter of the window, reaching past its bottom, and the page
    // scrolls to the rest rather than the popover hiding its choices.
    popup.style.setProperty(
      "--filter-available-height",
      `${Math.max(window.innerHeight / 4, window.innerHeight - popup.getBoundingClientRect().top - gap)}px`,
    );
  }
  close(restore = true) {
    this.open.set(null);
    if (restore) this.trigger?.focus();
  }
  selectVersion(select: HTMLSelectElement) {
    this.close(false);
    this.versionChange.emit(select.value);
    // A choice taken shows in `version` by the next render. One refused, or still being asked about, does
    // not, and the control goes back to the version listed.
    afterNextRender(() => (select.value = this.version()), { injector: this.injector });
  }
  selectType(type: (typeof resourceTypes)[number]["value"]) {
    this.draft.update((v) => ({
      ...v,
      types: v.types.includes(type)
        ? v.types.filter((t) => t !== type)
        : this.types
            .filter((t) => v.types.includes(t.value) || t.value === type)
            .map((t) => t.value),
    }));
  }
  preset(modified: DatePreset) {
    this.draft.update((v) => ({
      ...v,
      modified,
      ...dateBounds({ ...v, modified }),
    }));
  }
  editDate(key: "after" | "before", value: string) {
    this.draft.update((v) => ({
      ...v,
      modified: "custom",
      [key]: value || undefined,
    }));
  }
  apply() {
    if (this.open() === "date" && this.rangeError) return;
    const draft = this.draft();
    this.filtersChange.emit(
      this.open() === "type"
        ? { ...this.value(), types: draft.types }
        : {
            ...this.value(),
            modified: draft.after || draft.before ? draft.modified : undefined,
            after: draft.after,
            before: draft.before,
          },
    );
    this.close();
  }
  clearDraft() {
    this.draft.update((v) =>
      this.open() === "type" ? { ...v, types: [] } : withoutDates(v),
    );
  }
  clear(kind?: FilterKind) {
    // Clearing removes the button pressed, so focus goes to the chip of the filter it cleared, or
    // to the first chip when it cleared them all.
    const host = this.host.nativeElement;
    if (host.contains(document.activeElement))
      host
        .querySelectorAll<HTMLElement>("cedar-filter-chip button:not(.clear)")
        [kind ? filterKinds.indexOf(kind) : 0]?.focus();
    this.filtersChange.emit(
      kind === "type"
        ? { ...this.value(), types: [] }
        : kind === "date"
          ? withoutDates(this.value())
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
      !(
        target instanceof Node &&
        this.popoverContainers().some((container) => container.contains(target))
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
  @HostListener("keydown", ["$event"])
  key(event: KeyboardEvent) {
    if (!this.open()) return;
    if (event.key === "Tab") {
      const controls = [
        ...this.host.nativeElement.querySelectorAll<HTMLElement>(
          '[role="dialog"] button:not(:disabled), [role="dialog"] input',
        ),
      ];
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
