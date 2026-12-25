import { describe, expect, it } from "vitest";
import { CategoryNode, categoryLabels, validCategoryPaths, validCategoryTree } from "./category";
import { Resource } from "./resource";
import { validResourceReport } from "./resource-report";

const all = ["readCategory", "attachCategory", "detachCategory"];
const node = (id: string, name: string, capabilities: string[], children: CategoryNode[] = []): CategoryNode => ({
  "@id": id,
  "schema:name": name,
  currentUserPermissions: { capabilities },
  children,
});
const pathTo = (...names: string[]) =>
  ["CEDAR", ...names].map((name, i) => ({
    "@id": i ? name.toLowerCase() : "root",
    "schema:name": name,
  }));
const artifact = (over: Partial<Resource> = {}): Resource => ({
  "@id": "item",
  resourceType: "template",
  "schema:name": "Item",
  categories: [pathTo("Archive")],
  currentUserPermissions: { capabilities: ["readResource", "updateResource"] },
  ...over,
});

describe("category replies", () => {
  it("names each category by its path below the internal root, in name order", () => {
    const paths = [pathTo("Set 10"), pathTo("Set 2", "Part"), pathTo("Set 2"), pathTo("Archive")];
    expect(categoryLabels(paths, "en")).toEqual([
      { id: "archive", label: "Archive" },
      { id: "set 2", label: "Set 2" },
      { id: "part", label: "Set 2 / Part" },
      { id: "set 10", label: "Set 10" },
    ]);
    expect(categoryLabels([], "en")).toEqual([]);
  });
  it("refuses a tree with a repeated, unnamed or rightless category", () => {
    expect(
      validCategoryTree(node("root", "CEDAR", ["readCategory"], [node("biology", "Biology", all, [node("assay", "Assay", all)])])),
    ).toBe(true);
    for (const bad of [
      node("root", "CEDAR", all, [node("root", "Again", all)]),
      node("root", "CEDAR", all, [node("a", " ", all)]),
      node("root", "CEDAR", all, [{ ...node("a", "A", all), currentUserPermissions: undefined } as unknown as CategoryNode]),
      { ...node("root", "CEDAR", all), children: undefined },
      null,
    ])
      expect(validCategoryTree(bad)).toBe(false);
  });
  it("accepts a report without categories and refuses one with an empty or unnamed path", () => {
    const expected = artifact();
    expect(validCategoryPaths([pathTo("Biology")])).toBe(true);
    expect(validResourceReport(artifact({ categories: undefined }), expected)).toBe(true);
    expect(validResourceReport(artifact({ categories: [[]] }), expected)).toBe(false);
    expect(validResourceReport({ ...artifact(), categories: [[{ "@id": "x" }]] }, expected)).toBe(false);
  });
});
