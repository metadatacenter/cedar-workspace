/** Whether a value is a JSON object: neither null nor a list. */
export const isJsonObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/**
 * The JSON object a request carried or a document holds, or a failed test when the value is not one.
 *
 * Mocks record a request body as `unknown`, and parsed JSON is untyped. A spec reads fields from
 * either through this guard rather than through an assertion the compiler cannot check.
 */
export function jsonObject(value: unknown, description = "JSON object"): Record<string, unknown> {
  if (isJsonObject(value)) return value;
  const found =
    value === undefined || value === null
      ? "none"
      : Array.isArray(value)
        ? "a list"
        : `a ${typeof value}`;
  throw new Error(`Expected a ${description}, found ${found}`);
}
