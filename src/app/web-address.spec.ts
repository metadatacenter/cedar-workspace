import { describe, expect, it } from "vitest";
import { webAddress } from "./web-address";

describe("webAddress", () => {
  it.each([
    ["https://doi.org/10.1234/abc", "https://doi.org/10.1234/abc"],
    ["http://example.org", "http://example.org/"],
  ])("accepts the web address %s", (value, expected) => {
    expect(webAddress(value)).toBe(expected);
  });
  it.each([undefined, null, 5, "", "10.1234/abc", "/logout", "mailto:a@example.org", "javascript:alert(1)", "ftp://example.org"])(
    "refuses %j",
    (value) => {
      expect(webAddress(value)).toBeUndefined();
    },
  );
});
