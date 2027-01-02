import { TestBed } from "@angular/core/testing";
import { describe, expect, it, vi } from "vitest";
import { Backend, HttpError } from "./backend.service";
import { FilterDirectory, everyWord } from "./filter-directory";

const ann = "f41d7e08-6297-493d-9a60-787268075e33";
const bob = "0e97ec85-77a9-434c-8549-33f9eae22608";
const iri = "https://repo.example.org/users/" + ann;
const lookup = `/users/${ann}/display-name`;
const tree = {
  "@id": "root", "schema:name": "CEDAR", currentUserPermissions: { capabilities: [] },
  children: [{ "@id": "lab", "schema:name": "Laboratories", currentUserPermissions: { capabilities: [] }, children: [] }],
};
type Answer = (path: string) => unknown;
function setup(answer: Answer) {
  const request = vi.fn(async (path: string) => {
    const data = answer(path);
    if (data === undefined) throw new Error("Refused " + path);
    return { data, etag: null };
  });
  TestBed.configureTestingModule({
    providers: [{
      provide: Backend,
      useValue: {
        request,
        profile: { "@id": "https://repo.example.org/users/" + bob, homeFolderId: "home" },
        config: { userRestAPI: "https://user.example", resourceRestAPI: "https://resource.example" },
      },
    }],
  });
  return { request, directory: TestBed.inject(FilterDirectory), paths: () => request.mock.calls.map(([path]) => path) };
}
const settle = () => new Promise((resolve) => setTimeout(resolve));
const signal = new AbortController().signal;

describe("The names of what a filter holds", () => {
  it("are asked for once, with a mark in place of one on its way", async () => {
    const { directory, paths } = setup(() => ({ "@id": iri, "schema:name": " Ann Author " }));
    directory.want("person", ann);
    directory.want("person", ann);
    expect(directory.name("person", ann)).toBe("…");
    await settle();
    expect(directory.name("person", ann)).toBe("Ann Author");
    directory.want("person", ann);
    expect(paths()).toEqual([lookup]);
  });
  it("come from a page of a listing, whose first match the server may have left out", async () => {
    // The index counts two matches. The server drops the first, which the person may no longer read.
    const { directory, paths } = setup((path) => {
      if (path === lookup) throw new HttpError(404, "Older server");
      const limit = Number(new URLSearchParams(path.split("?")[1]).get("limit"));
      return path.startsWith("/search?")
        ? { resources: limit > 1 ? [{ "@id": "x", ownedBy: iri, ownedByUserName: "Ann Author" }] : [], totalCount: 2 }
        : undefined;
    });
    directory.want("person", ann);
    await settle();
    expect(directory.name("person", ann)).toBe("Ann Author");
    expect(paths()).toEqual([lookup, `/search?limit=50&owned_by=${ann}`]);
  });
  it("come from what a person made when they own nothing", async () => {
    const { directory } = setup((path) => {
      if (path === lookup) throw new HttpError(404, "Older server");
      return path.includes("created_by")
        ? { resources: [{ "pav:createdBy": iri, createdByUserName: "Ann Author" }] }
        : { resources: [] };
    });
    directory.want("person", ann);
    await settle();
    expect(directory.name("person", ann)).toBe("Ann Author");
  });
  it.each([
    null, {}, { "schema:name": "Ann" }, { "@id": iri }, { "@id": iri, "schema:name": "  " },
    { "@id": iri.replace(ann, bob), "schema:name": "Bob" },
    { "@id": iri.replace("repo", "other"), "schema:name": "Ann" },
  ])("rejects an unverifiable display name %j", async (answer) => {
    const { directory, paths } = setup(() => answer);
    directory.want("person", ann);
    await settle();
    expect(directory.name("person", ann)).toBe("Name unavailable");
    expect(paths()).toEqual([lookup]);
  });
  it("keeps a newly selected name when an earlier lookup finishes", async () => {
    const { directory } = setup(() => ({ "@id": iri, "schema:name": "Old name" }));
    directory.want("person", ann);
    directory.learn("person", ann, "Ann Author");
    await settle();
    expect(directory.name("person", ann)).toBe("Ann Author");
  });
  it("are unknown where they cannot be read, and asked for again when next wanted", async () => {
    let answers = false;
    const { directory, paths } = setup(() => (answers ? { "@id": "f", "schema:name": "HuBMAP" } : undefined));
    directory.want("folder", "f");
    await settle();
    expect(directory.name("folder", "f")).toBe("unknown");
    answers = true;
    directory.want("folder", "f");
    await settle();
    expect(directory.name("folder", "f")).toBe("HuBMAP");
    expect(paths()).toHaveLength(2);
  });
  it("of categories come from one reading of their tree", async () => {
    const { directory, paths } = setup((path) => (path === "/categories/tree" ? tree : undefined));
    directory.want("category", "lab");
    directory.want("category", "gone");
    await settle();
    expect(directory.name("category", "lab")).toBe("Laboratories");
    expect(directory.name("category", "gone")).toBe("unknown");
    expect(paths()).toEqual(["/categories/tree"]);
  });
  it("of a template come with its Yes/No fields", async () => {
    const { directory, paths } = setup((path) =>
      path === "/templates/t" ? { "@id": "t", "schema:name": "Study", "pav:version": "1.2.0", properties: {} } : undefined);
    directory.want("template", "t");
    await settle();
    expect(directory.template("t")).toEqual({ value: "t", label: "Study", icon: "template", note: "1.2.0" });
    expect(directory.yesNoFields("t")).toEqual([]);
    await directory.yesNo("t");
    expect(paths()).toHaveLength(1);
  });
});

describe("The choices a filter finds", () => {
  it("hold every word typed, none of which is read as query syntax", () => {
    expect(everyWord(" Clinical  OR (Trial* ")).toBe("clinical AND or AND \\(trial\\*");
    expect(everyWord("Ünnep 日本")).toBe("ünnep AND 日本");
    expect(everyWord("study")).toBe("study");
    expect(everyWord("  ")).toBe("");
  });
  it("leave out a mark that stands alone, unless nothing else was typed", () => {
    expect(everyWord("Study - 2")).toBe("study AND 2");
    expect(everyWord("covid-19 &")).toBe("covid\\-19");
    expect(everyWord("- (")).toBe("\\- AND \\(");
  });
  it("are templates by name, each with its version", async () => {
    const { directory, paths } = setup(() => ({
      resources: [{ "@id": "t1", "schema:name": "Clinical Study", "pav:version": "1.0.0" }, { "@id": "t2" }],
      totalCount: 9,
    }));
    expect(await directory.findTemplates("Clin stu", signal)).toEqual({
      options: [
        { value: "t1", label: "Clinical Study", icon: "template", note: "1.0.0" },
        { value: "t2", label: "unknown", icon: "template", note: undefined },
      ],
      more: true,
    });
    expect(directory.name("template", "t1")).toBe("Clinical Study");
    await directory.findTemplates("", signal);
    expect(paths()).toEqual([
      "/search?resource_types=template&sort=name&limit=50&q_fields=name&q=" + encodeURIComponent("clin AND stu"),
      "/search?resource_types=template&sort=name&limit=50",
    ]);
  });
  it("are folders by name, Home under its own icon", async () => {
    const { directory } = setup(() => ({
      resources: [{ "@id": "home", "schema:name": "Bob" }, { "@id": "f", "schema:name": "HuBMAP" }], totalCount: 2,
    }));
    expect(await directory.findFolders("b", signal)).toEqual({
      options: [{ value: "home", label: "Bob", icon: "home" }, { value: "f", label: "HuBMAP", icon: "folder" }],
      more: false,
    });
  });
  it("are the vocabularies the search index holds", async () => {
    const { directory, paths } = setup(() => ({ termSources: ["LOINC"], totalCount: 1 }));
    expect(await directory.findVocabularies("a&b", signal)).toEqual({
      options: [{ value: "LOINC", label: "LOINC" }], more: false,
    });
    expect(paths()).toEqual(["/search/term-sources?limit=50&q=a%26b"]);
  });
  it("are every folder inside another, over as many requests as it takes", async () => {
    const { directory, paths } = setup((path) => {
      const offset = Number(new URL(path, "https://x").searchParams.get("offset"));
      return { totalCount: 501, resources: [{ "@id": "f" + offset, "schema:name": "Folder " + offset }] };
    });
    expect(await directory.subfolders("home")).toEqual([
      { id: "f0", name: "Folder 0" }, { id: "f500", name: "Folder 500" },
    ]);
    expect(paths()).toHaveLength(2);
  });
});
