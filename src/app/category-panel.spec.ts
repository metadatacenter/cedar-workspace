import { TestBed } from "@angular/core/testing";
import { describe, expect, it, vi } from "vitest";
import { Backend, HttpError } from "./backend.service";
import { CategoryNode, categoryChoices, validCategoryPaths, validCategoryTree } from "./category";
import { CategoryChange, CategoryPanel } from "./category-panel";
import { Resource } from "./resource";
import { validResourceReport } from "./resource-report";
import { defined } from "../testing/defined";
import { host } from "../testing/host";
import { instance, instances } from "../testing/instance";

const all = ["readCategory", "attachCategory", "detachCategory"];
const node = (id: string, name: string, capabilities: string[], children: CategoryNode[] = []): CategoryNode => ({
  "@id": id,
  "schema:name": name,
  currentUserPermissions: { capabilities },
  children,
});
const tree = () =>
  node("root", "CEDAR", ["readCategory"], [
    node("biology", "Biology", all, [node("assay", "Assay", all)]),
    node("archive", "Archive", ["readCategory"]),
  ]);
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

async function render(resource = artifact(), request = vi.fn().mockResolvedValue({ data: tree(), etag: null })) {
  const report = vi.fn().mockResolvedValue({ data: resource, etag: null });
  TestBed.configureTestingModule({ providers: [{ provide: Backend, useValue: { request, report } }] });
  const fixture = TestBed.createComponent(CategoryPanel);
  fixture.componentRef.setInput("resource", resource);
  const changes: CategoryChange[] = [];
  // As Workspace does, give the panel back the categories it says changed.
  fixture.componentInstance.changed.subscribe((change) => {
    changes.push(change);
    fixture.componentRef.setInput("resource", { ...fixture.componentInstance.resource(), ...change.resource });
  });
  fixture.detectChanges();
  await vi.waitFor(() => expect(fixture.componentInstance.busy()).toBe(false));
  fixture.detectChanges();
  const el = host(fixture);
  return {
    fixture, el, request, report, changes,
    panel: fixture.componentInstance,
    tags: () => [...el.querySelectorAll("li span")].map((e) => e.textContent?.trim()),
    removals: () => instances(el.querySelectorAll("li button"), HTMLButtonElement, "remove button"),
  };
}

describe("the category panel", () => {
  it("names each category by its path below the root and excludes ancestors of attached categories", async () => {
    const widerTree = node("root", "CEDAR", ["readCategory"], [
      node("biology", "Biology", all, [node("assay", "Assay", all)]),
      node("clinical", "Clinical", all),
      node("archive", "Archive", ["readCategory"]),
    ]);
    const f = await render(
      artifact({ categories: [pathTo("Biology", "Assay"), pathTo("Archive")] }),
      vi.fn().mockResolvedValue({ data: widerTree, etag: null }),
    );
    expect(f.tags()).toEqual(["Archive", "Biology / Assay"]);
    // Archive may be read and not used, so it stays on the artifact and has no Remove.
    expect(f.removals().map((b) => b.getAttribute("aria-label"))).toEqual(["Remove category Biology / Assay"]);
    // Biology is an ancestor of attached Biology / Assay, so only Clinical is offered.
    expect(f.panel.offered().map((c) => c.label)).toEqual(["Clinical"]);
  });

  it("adds the category picked and shows what the report then says", async () => {
    const f = await render();
    f.report.mockResolvedValue({ data: artifact({ categories: [pathTo("Archive"), pathTo("Biology", "Assay")] }) });
    const box = instance(f.el.querySelector("input"), HTMLInputElement, "search box");
    box.value = "assay";
    box.dispatchEvent(new Event("input"));
    f.fixture.detectChanges();
    instance(f.el.querySelector('[role="option"]'), HTMLButtonElement, "option").click();
    await vi.waitFor(() => expect(f.changes).toHaveLength(1));
    expect(f.request).toHaveBeenLastCalledWith("/command/attach-categories", "POST", {
      artifactId: "item",
      categoryIds: ["assay"],
    });
    expect(f.changes[0]?.notice).toBe("Category “Biology / Assay” added.");
    f.fixture.detectChanges();
    expect(f.tags()).toEqual(["Archive", "Biology / Assay"]);
    expect(f.panel.offered().map((c) => c.label)).toEqual([]);
  });

  it("offers descendants of an attached category and reports when attaching one replaces the ancestor", async () => {
    const f = await render(artifact({ categories: [pathTo("Biology")] }));
    expect(f.panel.offered().map((c) => c.label)).toEqual(["Biology / Assay"]);
    f.report.mockResolvedValue({ data: artifact({ categories: [pathTo("Biology", "Assay")] }) });
    await f.panel.add("assay");
    expect(f.changes[0]?.notice).toBe("Replaced “Biology” with “Biology / Assay”.");
    f.fixture.detectChanges();
    expect(f.tags()).toEqual(["Biology / Assay"]);
  });

  it("excludes non-attachable categories from the picker while keeping retired attached categories removable", async () => {
    const retiredTree = node("root", "CEDAR", ["readCategory"], [
      { ...node("biology", "Biology", ["readCategory", "detachCategory"], [node("assay", "Assay", all)]), attachable: false },
    ]);
    const f = await render(
      artifact({ categories: [pathTo("Biology")] }),
      vi.fn().mockResolvedValue({ data: retiredTree, etag: null }),
    );
    expect(f.panel.offered().map((c) => c.label)).toEqual(["Biology / Assay"]);
    expect(f.removals().map((b) => b.getAttribute("aria-label"))).toEqual(["Remove category Biology"]);
  });

  it("removes a category", async () => {
    const f = await render(artifact({ categories: [pathTo("Biology")] }));
    f.report.mockResolvedValue({ data: artifact({ categories: [] }) });
    defined(f.removals()[0], "remove button").click();
    await vi.waitFor(() => expect(f.changes).toHaveLength(1));
    expect(f.request).toHaveBeenLastCalledWith("/command/detach-categories", "POST", {
      artifactId: "item",
      categoryIds: ["biology"],
    });
    expect(f.changes[0]).toEqual({
      resource: { "@id": "item", categories: [] },
      notice: "Category “Biology” removed.",
    });
    f.fixture.detectChanges();
    expect(f.el.textContent).toContain("No categories");
  });

  it("only lists the categories of an artifact the person may not edit", async () => {
    const f = await render(
      artifact({ categories: [pathTo("Biology")], currentUserPermissions: { capabilities: ["readResource"] } }),
    );
    expect(f.tags()).toEqual(["Biology"]);
    expect(f.el.querySelector("button, input")).toBeNull();
    expect(f.el.textContent).not.toContain("You do not have access");
    expect(f.request).not.toHaveBeenCalled();
  });

  it("says so when the person may use no category", async () => {
    const f = await render(
      artifact({ categories: [] }),
      vi.fn().mockResolvedValue({ data: node("root", "CEDAR", ["readCategory"], [node("archive", "Archive", ["readCategory"])]) }),
    );
    expect(f.el.textContent).toContain("You do not have access to add any category.");
    expect(f.el.querySelector("input")).toBeNull();
  });

  it.each([0, 403, 500])("after a change refused with %s, reads both again before another", async (status) => {
    const f = await render(artifact({ categories: [pathTo("Biology")] }));
    f.request.mockRejectedValueOnce(new HttpError(status, "Refused"));
    await f.panel.add("assay");
    f.fixture.detectChanges();
    expect(f.el.querySelector('[role="alert"]')?.textContent).toBe("Refused");
    expect(f.tags()).toEqual(["Biology"]);
    expect(f.removals().every((b) => b.disabled)).toBe(true);
    await f.panel.add("assay");
    expect(f.request).toHaveBeenCalledTimes(2);
    f.report.mockResolvedValue({ data: artifact({ categories: [pathTo("Biology", "Assay")] }) });
    await f.panel.load();
    f.fixture.detectChanges();
    expect(f.el.querySelector('[role="alert"]')).toBeNull();
    expect(f.tags()).toEqual(["Biology / Assay"]);
    // Reading again is not a change, so nothing is said of it.
    expect(f.changes.map((c) => c.notice)).toEqual([""]);
  });

  it("offers Retry when the categories cannot be read", async () => {
    const f = await render(artifact(), vi.fn().mockResolvedValueOnce({ data: { "@id": "root" } }));
    expect(f.el.querySelector('[role="alert"]')?.textContent).toBe("The server returned an invalid category list.");
    f.request.mockResolvedValue({ data: tree() });
    await f.panel.load();
    f.fixture.detectChanges();
    expect(f.panel.offered().map((c) => c.label)).toEqual(["Biology", "Biology / Assay"]);
  });

  it("drops the outcome of a change once another artifact is shown", async () => {
    const f = await render();
    let answer: (value: unknown) => void = () => undefined;
    f.request.mockReturnValueOnce(new Promise((resolve) => (answer = resolve)));
    const change = f.panel.add("biology");
    f.fixture.componentRef.setInput("resource", artifact({ "@id": "other", categories: [] }));
    f.fixture.detectChanges();
    answer({ data: {} });
    await change;
    expect(f.changes).toEqual([]);
    expect(f.report).not.toHaveBeenCalled();
  });
});

describe("category replies", () => {
  it("lists siblings in name order, each parent before its children", () => {
    const root = node("root", "CEDAR", all, [
      node("b", "Set 10", all),
      node("a", "Set 2", all, [node("c", "Part", all)]),
    ]);
    expect(categoryChoices(root, "en").map((c) => c.label)).toEqual(["Set 2", "Set 2 / Part", "Set 10"]);
  });
  it("refuses a tree with a repeated, unnamed or rightless category", () => {
    expect(validCategoryTree(tree())).toBe(true);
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
