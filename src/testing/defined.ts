/**
 * The value an index or a lookup returned, or a failed test when there is none. A lookup such as
 * `Storage.getItem` reports a missing entry as null, so null counts as none too.
 *
 * Specs read list elements, mock calls and query results by position. Under
 * `noUncheckedIndexedAccess` such a read may be undefined, and this guard states that the spec
 * expects a value there, failing with the description rather than with a later TypeError.
 */
export function defined<T>(value: T | null | undefined, description = "value"): T {
  if (value === undefined || value === null) throw new Error(`Expected a ${description}, found none`);
  return value;
}
