import { describe, expect, it } from "vitest";
import { HttpError } from "./backend.service";
import { covered } from "./covered-control";
import { alreadyListed, folded, nameMatches } from "./folded";
import { groupLabel } from "./group-label";
import { groupRefusal, refusedGroupName } from "./group-refusal";
import type { I18n } from "./i18n";

describe("text as a search compares it", () => {
  it("ignores case and accents in the page's language", () => {
    expect(folded("Café RESEARCHERS", "en")).toBe("cafe researchers");
    expect(folded("Műhely", "hu")).toBe("muhely");
  });
  it("finds a name by its words in any order, each from its beginning", () => {
    const matches = (name: string, ...texts: string[]) => texts.map((text) => nameMatches(name, text, "en"));
    expect(matches("Rosalind Franklin", "franklin rosalind", "Franklin, R", " fr  ros ", "lind fran", "")).toEqual([true, true, true, true, true]);
    expect(matches("Rosalind Franklin", "franklin ada", "lind rosa", "ranklin rosalind")).toEqual([false, false, false]);
    expect(matches("Conan O'Brien", "brien conan", "o'brien, con")).toEqual([true, true]);
    expect(matches("Émile Borel-Lévy", "levy emile")).toEqual([true]);
  });
  it("says why a name is left out, and nothing for a text that matches none", () => {
    const why = alreadyListed(["Inés García", "Sam García", "Bo Kim"], "en", (name) => `one ${name}`, () => "several");
    expect(why(" ines ")).toBe("one Inés García");
    expect(why("garcia")).toBe("several");
    expect(why("nobody")).toBe("");
    expect(why("kim, bo")).toBe("one Bo Kim");
  });
});

describe("a group's name where groups are chosen", () => {
  const i18n = { t: (_: string, { name }: { name: string }) => name + ", not the built-in group" } as unknown as I18n;
  it.each([
    ["Everyone", false, "Everyone, not the built-in group"],
    [" MINDENKI ", false, "MINDENKI, not the built-in group"],
    ["everybody", false, "everybody, not the built-in group"],
    ["Everyone", true, "Everyone"],
    ["Everyone in Lab 4", false, "Everyone in Lab 4"],
  ])("shows %s, built in: %s, as %s", (name, builtIn, shown) => {
    expect(groupLabel(name, builtIn, i18n)).toBe(shown);
  });
});

describe("how much of the page's controls a notice covers", () => {
  const box = (left: number, top: number, width: number, height: number) => ({ left, top, right: left + width, bottom: top + height });
  it("adds up the parts that overlap, and counts none that only touch", () => {
    const controls = [box(0, 0, 10, 10), box(20, 0, 10, 10)];
    expect(covered(box(5, 5, 20, 20), controls)).toBe(50);
    expect(covered(box(10, 0, 10, 10), controls)).toBe(0);
  });
});

describe("a refusal about a group", () => {
  const i18n = { t: (key: string, values?: object) => key + (values ? JSON.stringify(values) : "") } as unknown as I18n;
  const refused = (status: number, code?: string, parameters: Record<string, unknown> = {}) => {
    const error = new HttpError(status, "In English");
    return Object.assign(error, { code, parameters });
  };
  it.each([
    [refused(409, "groupAlreadyPresent"), 'Groups.NameTaken{"name":"Team"}'],
    [refused(400, "invalidInput", { maximumLength: 1000, length: 1200 }), 'Groups.NameTooLong{"limit":1000,"length":1200}'],
    [refused(400, "invalidInput"), "In English"],
    [refused(403, "groupCanBeModifiedOnlyByGroupAdmin"), "Groups.NotAdministrator"],
    [refused(403, "groupCanBeDeletedOnlyByGroupAdmin"), "Groups.NotAdministrator"],
    [refused(400, "userNotFound"), "Groups.UserMissing"],
    [refused(404), "Groups.Missing"],
    [refused(500), "In English"],
    [new Error("No connection"), "No connection"],
  ])("is worded by its code or status, and otherwise keeps its message", (error, said) => {
    expect(groupRefusal(error, i18n, "Team")).toBe(said);
  });
  it("counts a taken name as refused only when the server gives its code", () => {
    expect(refusedGroupName(refused(409, "groupAlreadyPresent"))).toBe(true);
    expect(refusedGroupName(refused(409))).toBe(false);
    expect(refusedGroupName(new Error("groupAlreadyPresent"))).toBe(false);
  });
});
