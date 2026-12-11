import { Pipe, PipeTransform, inject } from "@angular/core";
import { I18n } from "./i18n";

// English needs a singular and a plural form; Hungarian uses one form for both,
// and its map simply gives the same text under both keys.
const units = {
  minute: "FriendlyDate.MinutesAgo",
  hour: "FriendlyDate.HoursAgo",
  day: "FriendlyDate.DaysAgo",
} as const;

const MAX_FORMATTERS = 64;
const formatters = new Map<string, Intl.DateTimeFormat>();
let cachedClock: { ts: number; year: number; timeZone: string } | undefined;

function clockFor(now: number): { year: number; timeZone: string } {
  if (cachedClock?.ts !== now) {
    cachedClock = {
      ts: now,
      year: new Date(now).getFullYear(),
      timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone || "",
    };
  }
  return cachedClock;
}

function dateFormatter(locale: string, includeYear: boolean, timeZone: string): Intl.DateTimeFormat {
  const key = `${locale}|${includeYear ? 1 : 0}|${timeZone}`;
  let fmt = formatters.get(key);
  if (!fmt) {
    if (formatters.size >= MAX_FORMATTERS) {
      const oldest = formatters.keys().next().value;
      if (oldest !== undefined) formatters.delete(oldest);
    }
    fmt = new Intl.DateTimeFormat(locale, {
      day: "numeric",
      month: "short",
      ...(includeYear ? { year: "numeric" as const } : {}),
    });
    formatters.set(key, fmt);
  }
  return fmt;
}

/** Compact listing dates, using the viewer's local calendar for older dates. */
@Pipe({ name: "friendlyDate" })
export class FriendlyDatePipe implements PipeTransform {
  private readonly i18n = inject(I18n);
  transform(value: string | undefined, now: number, _version?: number): string {
    this.i18n.version();
    if (!value) return "—";
    const time = Date.parse(value);
    if (!Number.isFinite(time)) return "—";
    const age = now - time;
    if (age >= 0 && age < 7 * 86_400_000) {
      if (age < 60_000) return this.i18n.t("FriendlyDate.JustNow");
      const [size, unit] =
        age < 3_600_000
          ? ([60_000, "minute"] as const)
          : age < 86_400_000
            ? ([3_600_000, "hour"] as const)
            : ([86_400_000, "day"] as const);
      const count = Math.floor(age / size);
      return this.i18n.counted(units[unit], count);
    }
    const date = new Date(time);
    const clock = clockFor(now);
    return dateFormatter(
      this.i18n.locale("en-GB"),
      date.getFullYear() !== clock.year,
      clock.timeZone,
    ).format(date);
  }
}
