import { signal } from "@angular/core";
import { describe, expect, it } from "vitest";
import { ListSearch, listSearchThreshold } from "./list-search";

const rig = (count: number) => {
  const names = signal(["Zoë Ångström", ...Array.from({ length: count - 1 }, (_, i) => `Person ${i + 1}`)]);
  const i18n = {
    t: (_: string, values?: Record<string, unknown>) => `${String(values?.["shown"])} of ${String(values?.["count"])}`,
    version: signal(0),
    language: "en" as const,
  };
  return { names, search: new ListSearch(names, i18n) };
};

describe("list search", () => {
  it("is offered only for a long list, and stays while it is used", () => {
    expect(rig(listSearchThreshold).search.offered()).toBe(false);
    const { names, search } = rig(listSearchThreshold + 1);
    expect(search.offered()).toBe(true);
    search.query.set("zoe");
    names.set(["Zoë Ångström"]);
    expect(search.offered()).toBe(true);
    search.query.set("");
    expect(search.offered()).toBe(false);
  });
  it("shows the names that match, whatever their accents or order, and counts them", () => {
    const { search } = rig(12);
    expect([search.count(), search.nothing(), search.shows("anyone")]).toEqual(["", false, true]);
    search.query.set(" angstrom zoe ");
    expect([search.count(), search.nothing(), search.shows("Zoë Ångström"), search.shows("Person 1")]).toEqual([
      "1 of 12",
      false,
      true,
      false,
    ]);
    search.query.set("nobody");
    expect([search.count(), search.nothing()]).toEqual(["0 of 12", true]);
  });
  it("ends when it hides someone about to be shown", () => {
    const { search } = rig(12);
    search.query.set("person");
    search.reveal("Person 40");
    expect(search.query()).toBe("person");
    search.reveal("Sam Curator");
    expect(search.query()).toBe("");
  });
});
