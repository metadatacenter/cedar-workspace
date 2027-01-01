import { type DatePreset, type DateRange, rangeBounds, readRange, sendRange } from "./date-range";
import { type MoreFilters, moreFilterParams, moreFilterQuery, readMoreFilters } from "./more-filters";
import type { ResourceType } from "./resource";

export const resourceTypes: { value: ResourceType; label: string }[] = [
  { value: "folder", label: "ResourceTypes.folder" },
  { value: "template", label: "ResourceTypes.template" },
  { value: "element", label: "ResourceTypes.element" },
  { value: "field", label: "ResourceTypes.field" },
  { value: "instance", label: "ResourceTypes.instance" },
  { value: "value-constraint", label: "ResourceTypes.value-constraint" },
];
export { dateValue, parseDate } from "./date-range";
export type { DatePreset } from "./date-range";
export interface ListingFilters {
  types: ResourceType[];
  modified?: DatePreset;
  after?: string;
  before?: string;
  /** The filters of the More filters menu. */
  more: MoreFilters;
}
export const emptyFilters = (): ListingFilters => ({ types: [], more: {} });
/** The last-modified range, or nothing when the filter is not set. */
export const modifiedRange = ({ modified, after, before }: ListingFilters): DateRange | undefined =>
  modified && { preset: modified, after, before };
export function dateBounds(
  filter: ListingFilters,
  now = new Date(),
): { after?: string; before?: string } {
  const range = modifiedRange(filter);
  return range ? rangeBounds(range, now) : {};
}
export function filtersFromParams(params: URLSearchParams): ListingFilters {
  const named = (params.get("resource_types") || "").split(",");
  const types = resourceTypes.filter((t) => named.includes(t.value)).map((t) => t.value);
  const range = readRange(params.get("modified"), params.get("after"), params.get("before"));
  return {
    types,
    modified: range?.preset,
    after: range?.after,
    before: range?.before,
    more: readMoreFilters(params, types),
  };
}
export function filterQuery(
  filter: ListingFilters,
): Record<string, string | null> {
  const more = moreFilterQuery(filter.more);
  return {
    resource_types: filter.types.length ? filter.types.join(",") : null,
    modified: filter.modified || null,
    after: filter.modified === "custom" ? filter.after || null : null,
    before: filter.modified === "custom" ? filter.before || null : null,
    ...more,
    ...Object.fromEntries(moreFilterParams.filter((param) => !(param in more)).map((param) => [param, null])),
    offset: null,
  };
}
export function applyListingFilters(
  query: URLSearchParams,
  params: URLSearchParams,
  now = new Date(),
): void {
  const filter = filtersFromParams(params);
  if (filter.types.length) query.set("resource_types", filter.types.join(","));
  const range = modifiedRange(filter);
  if (range) sendRange(query, "modified", range, now);
}
