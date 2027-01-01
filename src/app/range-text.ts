import { Injectable, inject } from "@angular/core";
import { type DatePreset, type DateRange, parseDate } from "./date-range";
import { I18n } from "./i18n";

/** The wording of a range of days, which the Last modified and Created filters share. */
@Injectable({ providedIn: "root" })
export class RangeText {
  private readonly i18n = inject(I18n);
  private formatter?: { key: string; format: Intl.DateTimeFormat };
  private presetsCache?: { version: number; year: number; list: { value: DatePreset; label: string }[] };

  private day(value: string): string {
    const locale = this.i18n.locale("en-GB");
    const timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone || "";
    const key = `${locale}|${timeZone}`;
    if (this.formatter?.key !== key)
      this.formatter = {
        key,
        format: new Intl.DateTimeFormat(locale, { day: "numeric", month: "short", year: "numeric" }),
      };
    return this.formatter.format.format(parseDate(value)!);
  }
  /** The ranges a person can choose by name. */
  presets(): { value: DatePreset; label: string }[] {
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
          { value: "last-year", label: t("Filters.Presets.LastYear", { year: year - 1 }) },
          { value: "custom", label: t("Filters.Presets.Custom") },
        ],
      };
    }
    return this.presetsCache.list;
  }
  /** What a range says, or nothing when it names no day. */
  text(range: DateRange | undefined): string {
    if (!range) return "";
    const { preset, after, before } = range;
    if (preset !== "custom") return this.presets().find((known) => known.value === preset)?.label ?? "";
    if (after && before) return this.i18n.t("Filters.Range", { after: this.day(after), before: this.day(before) });
    if (after) return this.i18n.t("Filters.From", { date: this.day(after) });
    return before ? this.i18n.t("Filters.Through", { date: this.day(before) }) : "";
  }
}
