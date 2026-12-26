import { TestBed } from "@angular/core/testing";
import { describe, expect, it } from "vitest";
import { host as rendered } from "../testing/host";
import { CategoryNode } from "./category";
import { CategoryTree } from "./category-tree";

const node = (id: string, name: string, children: CategoryNode[] = []): CategoryNode => ({
  "@id": id,
  "schema:name": name,
  currentUserPermissions: { capabilities: [] },
  children,
});
const root = () =>
  node("root", "CEDAR", [
    node("cells", "Cell Biology", [node("lines", "Cell Lines"), node("organelles", "Organelles", [node("ribosomes", "Ribosomes")])]),
    node("archive", "Archive", [node("old", "Old cells")]),
  ]);

describe("the category tree", () => {
  async function tree(inputs: Record<string, unknown> = {}) {
    const fixture = TestBed.createComponent(CategoryTree);
    const set = async (values: Record<string, unknown>) => {
      for (const [key, value] of Object.entries(values)) fixture.componentRef.setInput(key, value);
      await fixture.whenStable();
    };
    await set({ root: root(), ...inputs });
    const host = fixture.componentInstance;
    const click = async (id: string) => {
      rendered(fixture).querySelector<HTMLElement>(`[data-category="${id}"] .toggle`)?.click();
      await fixture.whenStable();
    };
    return { host, set, click, names: () => host.rows().map((row) => row.name) };
  }

  it("opens the categories above one just added, though another is selected", async () => {
    const { set, names } = await tree({ selected: "cells" });
    expect(names()).toEqual(["Archive", "Cell Biology"]);
    await set({ added: "organelles" });
    expect(names()).toEqual(["Archive", "Cell Biology", "Cell Lines", "Organelles"]);
  });

  it("lets a category a search finds be opened, and any be closed", async () => {
    const { set, click, names } = await tree({ query: "organelles" });
    expect(names()).toEqual(["Cell Biology", "Organelles"]);
    await click("organelles");
    expect(names()).toEqual(["Cell Biology", "Organelles", "Ribosomes"]);
    await click("cells");
    expect(names()).toEqual(["Cell Biology"]);
    // Another search starts afresh, and holds everything within a category it finds.
    await set({ query: "cell" });
    expect(names()).toEqual(["Archive", "Old cells", "Cell Biology", "Cell Lines", "Organelles"]);
  });

  it("gives Tab to the selected category, however it came to be selected", async () => {
    const { host, set } = await tree({ selected: "archive" });
    await set({ selected: "lines" });
    expect(host.stop()).toBe("lines");
    await set({ root: node("root", "CEDAR", [node("archive", "Archive")]), selected: "" });
    expect(host.stop()).toBe("archive");
  });
});
