/**
 * The string a value holds, or a failed test when it holds something else.
 *
 * Mocks record a request body as `unknown`, so an identity read from one is `unknown` too. A spec
 * that builds a path from such an identity reads it through this guard.
 */
export function text(value: unknown, description = "text"): string {
  if (typeof value === "string") return value;
  const found = value === undefined || value === null ? "none" : `a ${typeof value}`;
  throw new Error(`Expected ${description} as a string, found ${found}`);
}
