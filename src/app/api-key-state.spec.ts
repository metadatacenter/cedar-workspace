import { describe, expect, it } from "vitest";
import type { ApiKey } from "./account-types";
import { acknowledgesKeys, canChangeKey, validApiKeys } from "./api-key-state";

const key = (id: string, enabled = true, value = "secret-" + id): ApiKey => ({
  id,
  key: value,
  enabled,
});

describe("API key validation", () => {
  it("accepts keys with an identity, a value and an enabled flag", () => {
    expect(
      validApiKeys([
        key("a"),
        { ...key("b", false), description: "CI", serviceName: null },
      ]),
    ).toBe(true);
    expect(validApiKeys([])).toBe(true);
  });
  it.each([
    ["an entry that is not an object", "key"],
    ["a blank identity", { ...key("a"), id: " " }],
    ["a blank value", { ...key("a"), key: "" }],
    ["an enabled flag that is not a flag", { ...key("a"), enabled: "true" }],
    ["a description that is not text", { ...key("a"), description: 1 }],
    ["a service name that is not text", { ...key("a"), serviceName: false }],
  ])("refuses %s", (_name, invalid) => {
    expect(validApiKeys([key("z"), invalid])).toBe(false);
  });
  it("refuses two keys with one identity", () => {
    expect(validApiKeys([key("a"), key("a", false, "other")])).toBe(false);
  });
});

describe("API key changes", () => {
  it("keeps one enabled key and allows at most twenty", () => {
    const keys = [key("a"), key("b", false)];
    expect(canChangeKey(keys, "delete", keys[0])).toBe(false);
    expect(canChangeKey(keys, "delete", keys[1])).toBe(true);
    expect(canChangeKey(keys, "regenerate", keys[0])).toBe(true);
    expect(canChangeKey(keys, "regenerate", key("a"))).toBe(false);
    expect(
      canChangeKey(
        Array.from({ length: 20 }, (_, i) => key(String(i))),
        "create",
      ),
    ).toBe(false);
  });
  it("counts a create as acknowledged only when a new identity appears", () => {
    const before = [key("a")];
    expect(acknowledgesKeys(before, [key("a"), key("b")], "create")).toBe(true);
    expect(
      acknowledgesKeys(before, [key("a", true, "changed")], "create"),
    ).toBe(false);
    expect(acknowledgesKeys(before, [], "create")).toBe(false);
  });
  it("counts a delete as acknowledged only when the key is gone", () => {
    const before = [key("a"), key("b")];
    expect(acknowledgesKeys(before, [key("a")], "delete", before[1])).toBe(
      true,
    );
    expect(acknowledgesKeys(before, before, "delete", before[1])).toBe(false);
    expect(
      acknowledgesKeys(before, [key("a"), key("c")], "delete", before[1]),
    ).toBe(true);
  });
  it("counts a regeneration as acknowledged only when the same key has a new value", () => {
    const before = [key("a"), key("b")];
    expect(
      acknowledgesKeys(
        before,
        [key("a"), key("b", true, "new")],
        "regenerate",
        before[1],
      ),
    ).toBe(true);
    expect(acknowledgesKeys(before, before, "regenerate", before[1])).toBe(
      false,
    );
    expect(
      acknowledgesKeys(
        before,
        [key("a", true, "new"), key("b")],
        "regenerate",
        before[1],
      ),
    ).toBe(false);
    expect(
      acknowledgesKeys(
        before,
        [key("b", true, "new")],
        "regenerate",
        undefined,
      ),
    ).toBe(false);
  });
});
