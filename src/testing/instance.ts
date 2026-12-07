/**
 * The value a query, a fixture or an event returned, or a failed test when it is missing or is
 * not an instance of the expected class.
 *
 * `querySelector` returns any `Element`, `nativeElement` and parsed JSON are untyped, and a
 * rejected promise yields `unknown`. Specs need the class they expect there, such as an
 * `HTMLInputElement` or an `HttpError`. This guard checks that class at run time, so the spec reads
 * the value through its real type rather than through an assertion the compiler cannot check.
 */
export function instance<T extends object>(
  value: unknown,
  type: abstract new (...args: never[]) => T,
  description = "value",
): T {
  if (value instanceof type) return value;
  const found =
    value === undefined || value === null
      ? "none"
      : typeof value === "object"
        ? `a ${value.constructor?.name ?? "object"}`
        : `a ${typeof value}`;
  throw new Error(`Expected a ${description}, found ${found}`);
}

/**
 * The values a query returned, or a failed test when any of them is not an instance of the expected
 * class. Each value is checked as {@link instance} checks one.
 */
export function instances<T extends object>(
  values: Iterable<unknown>,
  type: abstract new (...args: never[]) => T,
  description = "value",
): T[] {
  return Array.from(values, (value) => instance(value, type, description));
}
