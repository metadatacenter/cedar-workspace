export const datePresets = ["today", "week", "month", "year", "last-year", "custom"] as const;
export type DatePreset = (typeof datePresets)[number];
/** A range of days. The bounds, as YYYY-MM-DD, belong to a custom range, and either may be missing. */
export interface DateRange {
  preset: DatePreset;
  after?: string;
  before?: string;
}
export function parseDate(value: string | null | undefined): Date | undefined {
  if (!value || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return undefined;
  const [year, month, day] = value.split("-").map(Number);
  if (year === undefined || month === undefined || day === undefined)
    return undefined;
  const date = new Date(0);
  date.setFullYear(year, month - 1, day);
  date.setHours(0, 0, 0, 0);
  return date.getFullYear() === year &&
    date.getMonth() === month - 1 &&
    date.getDate() === day
    ? date
    : undefined;
}
export function dateValue(date: Date): string {
  return `${String(date.getFullYear()).padStart(4, "0")}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}
/** The first and last day of a range, both of which it includes. */
export function rangeBounds(range: DateRange, now = new Date()): { after?: string; before?: string } {
  if (range.preset === "custom") return { after: range.after, before: range.before };
  const start = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  let end: Date | undefined;
  switch (range.preset) {
    case "week":
      start.setDate(start.getDate() - 6);
      break;
    case "month":
      start.setDate(start.getDate() - 29);
      break;
    case "year":
      start.setMonth(0, 1);
      break;
    case "last-year":
      start.setFullYear(start.getFullYear() - 1, 0, 1);
      end = new Date(start.getFullYear(), 11, 31);
      break;
  }
  return { after: dateValue(start), before: dateValue(end || now) };
}
/** The range an address names, or none. A bound that is no date is left out. */
export function readRange(
  preset: string | null,
  after: string | null,
  before: string | null,
): DateRange | undefined {
  const known = datePresets.find((value) => value === preset);
  if (!known) return undefined;
  return {
    preset: known,
    after: parseDate(after) ? after! : undefined,
    before: parseDate(before) ? before! : undefined,
  };
}
/** Send a range as the instants the server compares. The second is the end of the last day. */
export function sendRange(
  query: URLSearchParams,
  name: "modified" | "created",
  range: DateRange,
  now = new Date(),
): void {
  const bounds = rangeBounds(range, now);
  const after = parseDate(bounds.after),
    before = parseDate(bounds.before);
  if (after) query.set(`${name}_after`, after.toISOString());
  if (before) {
    before.setDate(before.getDate() + 1);
    query.set(`${name}_before`, before.toISOString());
  }
}
/** What is wrong with the bounds typed, as a translation key, or nothing. */
export function rangeProblem(range: Pick<DateRange, "after" | "before"> | undefined): string {
  const { after, before } = range ?? {};
  if ((after && !parseDate(after)) || (before && !parseDate(before))) return "Filters.InvalidDate";
  return after && before && after > before ? "Filters.RangeOrder" : "";
}
