import { afterEach, describe, expect, it } from "vitest";
import {
  ActionJournal,
  ActionJournalStore,
  actionJournalScope,
  readActionJournal,
} from "./action-journal";

const minted =
  "https://repo.example/templates/0f8fad5b-d9cb-469f-a165-70867728950e";
const scope = actionJournalScope("api", "user", "copy", "item", "folder");
const entry = (overrides: Record<string, unknown> = {}): ActionJournal =>
  ({
    format: "cedar-workspace-action",
    version: 1,
    scope,
    id: minted,
    values: { name: "Copy", description: "", version: [1, 0, 0] },
    uncertain: true,
    ...overrides,
  }) as ActionJournal;
const values = (overrides: Record<string, unknown>) => ({
  values: { ...entry().values, ...overrides },
});
const read = (value: unknown, collection: "templates" | null = "templates") =>
  readActionJournal(JSON.stringify(value), scope, collection);

describe("Action journal scope", () => {
  it("separates every part of the scope", () => {
    const parts = ["api", "user", "copy", "item", "folder"];
    expect(
      JSON.parse(actionJournalScope("api", "user", "copy", "item", "folder")),
    ).toEqual(parts);
    for (let i = 0; i < parts.length; i++) {
      const other = [...parts];
      other[i] = "other";
      expect(
        actionJournalScope(
          ...(other as [string, string, string, string, string]),
        ),
      ).not.toBe(scope);
    }
  });
});

describe("Action journal reading", () => {
  it("accepts an entry for a created identity, and one for a publish that creates none", () => {
    expect(read(entry())).toEqual(entry());
    expect(read(entry({ id: null }), null).id).toBeNull();
  });
  it.each<[string, Record<string, unknown>]>([
    ["another format", { format: "cedar-workspace-draft" }],
    ["another version", { version: 2 }],
    [
      "another scope",
      { scope: actionJournalScope("api", "user", "draft", "item", "folder") },
    ],
    [
      "an identity that was not minted",
      { id: "https://repo.example/templates/x" },
    ],
    ["no values", { values: undefined }],
    ["a name that is not text", values({ name: 1 })],
    ["a description that is not text", values({ description: null })],
    ["a version that is not a list", values({ version: "1.0.0" })],
    ["a version with two parts", values({ version: [1, 0] })],
    ["a negative version part", values({ version: [1, -1, 0] })],
    ["a fractional version part", values({ version: [1, 0.5, 0] })],
    ["an uncertain flag that is not a flag", { uncertain: "yes" }],
  ])("refuses an entry with %s", (_name, overrides) => {
    expect(() => read(entry(overrides))).toThrow();
  });
  it("refuses an identity for an action that creates none", () => {
    expect(() => read(entry(), null)).toThrow();
  });
});

describe("Action journal store", () => {
  afterEach(() => sessionStorage.clear());
  it("keeps one entry per scope", () => {
    const store = new ActionJournalStore(scope, sessionStorage);
    expect(store.read("templates")).toBeNull();
    store.write(entry());
    expect(sessionStorage.getItem("cedar.action.journal:" + scope)).toBe(
      JSON.stringify(entry()),
    );
    expect(store.read("templates")).toEqual(entry());
    store.clear();
    expect(store.read("templates")).toBeNull();
  });
});
