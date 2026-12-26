import { TestBed } from "@angular/core/testing";
import { describe, expect, it } from "vitest";
import { host as rendered } from "../testing/host";
import { CategoryNode } from "./category";
import { CategoryTree, typingPause } from "./category-tree";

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
    const picked: string[] = [];
    host.picked.subscribe((id) => picked.push(id));
    let now = 0;
    /** Type keys one after another, and say which row each leaves Tab on. */
    const type = async (keys: string[], pause = 100) => {
      const stops: string[] = [];
      for (const key of keys) {
        const event = new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true });
        Object.defineProperty(event, "timeStamp", { value: (now += pause) });
        rendered(fixture).querySelector("[role=tree]")?.dispatchEvent(event);
        await fixture.whenStable();
        stops.push(host.stop());
      }
      return stops;
    };
    return { host, set, click, type, picked, names: () => host.rows().map((row) => row.name) };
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

  it("moves to a category by the start of its name", async () => {
    const { type, picked, set } = await tree({ added: "organelles" });
    // Archive, Cell Biology, Cell Lines, Organelles.
    expect(await type(["c", "c", "c"])).toEqual(["cells", "lines", "cells"]);
    expect(await type(["o"], typingPause + 1)).toEqual(["organelles"]);
    // Letters typed together make one name, whose space picks nothing. Shift types no letter.
    await type(["Home"], typingPause + 1);
    expect(await type([..."cell", " ", "Shift", "L"])).toEqual(["cells", "cells", "cells", "cells", "cells", "cells", "lines"]);
    expect(picked).toEqual([]);
    expect(await type(["z"], typingPause + 1)).toEqual(["lines"]);
    await type([" "], typingPause + 1);
    expect(picked).toEqual(["lines"]);
    await set({ root: node("root", "CEDAR", [node("archive", "Archive"), node("elan", "Élan"), node("aardvark", "Aardvark")]) });
    expect(await type(["e"], typingPause + 1)).toEqual(["elan"]);
    expect(await type(["Home", "a", "a"], typingPause - 1)).toEqual(["aardvark", "archive", "aardvark"]);
  });

  it("gives Tab to the selected category, however it came to be selected", async () => {
    const { host, set } = await tree({ selected: "archive" });
    await set({ selected: "lines" });
    expect(host.stop()).toBe("lines");
    await set({ root: node("root", "CEDAR", [node("archive", "Archive")]), selected: "" });
    expect(host.stop()).toBe("archive");
  });
});
