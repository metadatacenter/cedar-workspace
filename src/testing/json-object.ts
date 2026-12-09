import type { CeeExactNumber, CeeJsonObject, CeeJsonValue } from "cedar-embeddable-editor";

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

/** Whether a value is one of CEE's exact numbers, which keep a number's source digits. */
const isExactNumber = (value: object): value is CeeExactNumber =>
  "cedarExactDecimal" in value && value.cedarExactDecimal === true;

/** Whether a value is JSON as CEE holds it, checked through every list and object it contains. */
const isCeeJsonValue = (value: unknown): value is CeeJsonValue =>
  value === null ||
  typeof value === "string" ||
  typeof value === "number" ||
  typeof value === "boolean" ||
  (Array.isArray(value)
    ? value.every(isCeeJsonValue)
    : typeof value === "object" && (isExactNumber(value) || Object.values(value).every(isCeeJsonValue)));

/** Whether a value is a JSON object as CEE holds one, checked through every value it contains. */
export const isCeeJsonObject = (value: unknown): value is CeeJsonObject =>
  isJsonObject(value) && !isExactNumber(value) && Object.values(value).every(isCeeJsonValue);

/**
 * The document a request carried, as CEE holds one, or a failed test when the value is not one.
 *
 * The page sends an instance through a request whose body is `unknown`. A fixture that stores the
 * instance, or answers with it, needs it as CEE's type. This guard checks every value it holds.
 */
export function ceeJsonObject(value: unknown, description = "document"): CeeJsonObject {
  if (isCeeJsonObject(value)) return value;
  throw new Error(`Expected a ${description} that holds only JSON values`);
}
