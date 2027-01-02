import { TestBed } from "@angular/core/testing";
import { describe, expect, it, vi } from "vitest";
import { host } from "../testing/host";
import { instance, instances } from "../testing/instance";
import { type MoreFilterId, type MoreFilters } from "./more-filters";
import { MoreFiltersMenu } from "./more-filters-menu";
import type { ResourceType } from "./resource";

async function render(set: MoreFilters = {}, types: ResourceType[] = [], community = false) {
  const fixture = TestBed.createComponent(MoreFiltersMenu);
  fixture.componentRef.setInput("set", set);
  fixture.componentRef.setInput("types", types);
  fixture.componentRef.setInput("community", community);
  const chosen: MoreFilterId[] = [];
  fixture.componentInstance.chosen.subscribe((id) => chosen.push(id));
  await fixture.whenStable();
  const element = host(fixture);
  const text = (selector: string, within: Element = element) =>
    [...within.querySelectorAll(selector)].map((found) => found.textContent!.trim());
  const box = instance(element.querySelector("input"), HTMLInputElement, "find box");
  const buttons = () => instances(element.querySelectorAll("button"), HTMLButtonElement, "menu row");
  return {
    fixture, element, chosen, box, buttons,
    groups: () => {
      const groups: Record<string, string[]> = {};
      for (const group of element.querySelectorAll("[role=group]")) groups[text(".heading", group)[0]!] = text(".name", group);
      return groups;
    },
    row: (name: string) => buttons().find((button) => button.querySelector(".name")?.textContent?.trim() === name)!,
    type: async (words: string) => {
      box.value = words;
      box.dispatchEvent(new Event("input"));
      await fixture.whenStable();
    },
    key: (name: string) => {
      const event = new KeyboardEvent("keydown", { key: name, bubbles: true, cancelable: true });
      document.activeElement!.dispatchEvent(event);
      return event.defaultPrevented;
    },
  };
}
const resource = ["Created", "Category", "Status", "Folder", "Owner"];

describe("The More filters menu", () => {
  it("finds people filters by their aliases in menu order", async () => {
    const menu = await render();
    await menu.type("creator");
    expect(menu.groups()).toEqual({ "Any resource": ["Created by"] });
    await menu.type("user");
    expect(menu.groups()).toEqual({ "Any resource": ["Owner", "Created by"] });
  });
  it("lists ten filters under their groups, and all 18 when asked", async () => {
    const menu = await render();
    expect(menu.groups()).toEqual({
      "Any resource": resource,
      "Value constraints and fields": ["Answer", "Number of answers", "Vocabulary"],
      Instances: ["Template", "Field value"],
    });
    const all = menu.row("Show all 18 filters");
    expect(all.getAttribute("aria-expanded")).toBe("false");
    all.click();
    await menu.fixture.whenStable();
    expect(menu.groups()).toEqual({
      "Any resource": ["Created", "Category", "Status", "Folder", "Version range", "OpenView", "Search in", "Owner", "Created by"],
      "Value constraints and fields": ["Answer", "Number of answers", "Vocabulary", "Datatype", "Source", "Rule kind"],
      Instances: ["Template", "Field value", "Yes/No answer"],
    });
    expect(menu.element.querySelector(".groups")?.classList.contains("two")).toBe(true);
    expect(menu.row("Show fewer").getAttribute("aria-expanded")).toBe("true");
    menu.row("Show fewer").click();
    await menu.fixture.whenStable();
    expect(menu.groups()["Instances"]).toEqual(["Template", "Field value"]);
  });
  it("finds filters by name among all 18, under their groups", async () => {
    const menu = await render();
    await menu.type("AN");
    expect(menu.groups()).toEqual({
      "Any resource": ["Version range"],
      "Value constraints and fields": ["Answer", "Number of answers"],
      Instances: ["Yes/No answer"],
    });
    expect(menu.row("Show all 18 filters")).toBeUndefined();
    await menu.type("nothing");
    expect(menu.groups()).toEqual({});
    expect(menu.element.querySelector("p.hint")?.textContent).toBe("No filter matches.");
    await vi.waitFor(() =>
      expect(menu.element.querySelector("[role=status]")?.textContent).toContain("No filter matches."));
  });
  it("says why a filter cannot be set, and does not set it", async () => {
    const menu = await render({ template: "templates/t" });
    const reason = (name: string) => menu.row(name).querySelector(".reason")?.textContent;
    expect(reason("Status")).toBe("Not with Template");
    expect(reason("Number of answers")).toBe("Not with Template");
    expect(reason("Answer")).toBeUndefined();
    expect(menu.row("Status").getAttribute("aria-disabled")).toBe("true");
    menu.row("Status").click();
    expect(menu.chosen).toEqual([]);
    menu.row("Answer").click();
    expect(menu.chosen).toEqual(["answer"]);
  });
  it("names the filter or the page in the way", async () => {
    const reason = async (...args: Parameters<typeof render>) =>
      (await render(...args)).row("Template").querySelector(".reason")?.textContent;
    expect(await reason({ status: "draft" })).toBe("Not with Status");
    expect(await reason({}, ["field"])).toBe("Not with Type");
    expect(await reason({}, [], true)).toBe("Not in Community Folders");
  });
  it("moves between the box and the rows with the arrow keys", async () => {
    const menu = await render();
    menu.box.focus();
    expect(menu.key("ArrowDown")).toBe(true);
    expect(document.activeElement).toBe(menu.row("Created"));
    menu.key("ArrowDown");
    expect(document.activeElement).toBe(menu.row("Category"));
    menu.key("End");
    expect(document.activeElement).toBe(menu.row("Show all 18 filters"));
    menu.key("ArrowDown");
    expect(document.activeElement).toBe(menu.row("Show all 18 filters"));
    menu.key("Home");
    menu.key("ArrowUp");
    expect(document.activeElement).toBe(menu.box);
    expect(menu.key("Home")).toBe(false);
  });
  it("takes the first filter found, past one that cannot be set, when Enter is pressed in the box", async () => {
    const menu = await render({ template: "templates/t" });
    menu.box.focus();
    menu.key("Enter");
    expect(menu.chosen).toEqual([]);
    await menu.type("s");
    menu.key("Enter");
    // Status is not for instances, so OpenView's neighbour Search in comes first.
    expect(menu.chosen).toEqual(["searchIn"]);
  });
});
