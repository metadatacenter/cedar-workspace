import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { type ListingFilters, filterQuery, filtersFromParams } from "./listing-filters";
import {
  type FilterValues,
  type ListingPlace,
  type MoreFilterId,
  type MoreFilters,
  changeInPlace,
  datatypeFamilies,
  datatypeFamilyNames,
  everywhere,
  filterGroups,
  filterProblem,
  filtersInPlace,
  joinTexts,
  moreFilterParams,
  moreFilterQuery,
  moreFilters,
  ruleKinds,
  settled,
  splitTexts,
  unavailable,
  withFilter,
} from "./more-filters";
import { type ResourceType, listingPath, listingPlace } from "./resource";
import { useDeploymentDomain } from "./resource-address";

const other = "f41d7e08-6297-493d-9a60-787268075e33";
/** Selectors are shortened only where they hold a UUID, as every identity the server mints does. */
const uuid = (n: number) => `00000000-0000-4000-8000-00000000000${n}`;
const folder1 = "folders/" + uuid(1);
const folder2 = "folders/" + uuid(2);
const homeFolder = "folders/" + uuid(3);
const template1 = "templates/" + uuid(4);
const template2 = "templates/" + uuid(5);
const base = "https://repo.example.org/";
const categories = ["https://repo.example.org/categories/a", "https://repo.example.org/categories/b"];
/** One value of each filter that uses every part of it. */
const values: FilterValues = {
  owner: ["me", other],
  created: { preset: "custom", after: "2026-12-01", before: "2026-12-31" },
  category: { ids: categories, all: true },
  status: "draft",
  folder: folder1,
  creator: [other],
  versions: { from: "2.0", to: "3" },
  openView: "false",
  searchIn: ["name", "identifier"],
  answer: { answers: ["Female", "Male"], any: true, whole: true },
  answerCount: { from: "2", to: "10" },
  vocabulary: ["LOINC", "NCIT"],
  datatype: ["numeric", "temporal"],
  source: ["bioportal", "fhir"],
  rule: ["branch", "ontology"],
  template: template1,
  field: { from: "disease", to: "CRC" },
  yesNo: [
    { path: "/Specimen/Frozen", answer: "true" },
    { path: "/Specimen/a~1b c", answer: "unanswered" },
  ],
};
const ids = moreFilters.map(({ id }) => id);
const home = base + homeFolder;
const address = (filters: Partial<ListingFilters>, at: Record<string, string> = {}) =>
  new URLSearchParams([
    ...Object.entries(at),
    ...Object.entries(filterQuery({ types: [], more: {}, ...filters })).filter(
      (entry): entry is [string, string] => entry[1] !== null,
    ),
  ]);
const request = (params: URLSearchParams) => new URL(listingPath(params, home, "name", 0), "https://api.example.org");
/** What a search everywhere sends for some filters, without the parameters every listing sends. */
const sent = (more: MoreFilters, at: Record<string, string> = { search: "" }) => {
  const query = request(address({ more }, at)).searchParams;
  for (const param of ["sort", "limit", "offset"]) query.delete(param);
  return Object.fromEntries([...new Set(query.keys())].map((key) => [key, query.getAll(key).join(" & ")]));
};

beforeEach(() => {
  useDeploymentDomain("example.org");
  vi.useFakeTimers({ now: new Date(2026, 11, 31, 12) });
});
afterEach(() => {
  vi.useRealTimers();
  useDeploymentDomain(null);
});

describe("The filters of the More filters menu", () => {
  it("are 18, ten of which the menu lists first", () => {
    expect(moreFilters).toHaveLength(18);
    expect(moreFilters.filter(({ first }) => first).map(({ id }) => id)).toEqual([
      "created", "category", "status", "folder", "owner", "answer", "answerCount", "vocabulary", "template", "field",
    ]);
  });
  it("use the user icon for Owner and Created by", () => {
    const people = moreFilters.filter(({ id }) => id === "owner" || id === "creator");
    expect(people.map(({ icon }) => icon)).toEqual(["user", "user"]);
  });
  it("stand in the order of their groups and share no address parameter", () => {
    const groups = moreFilters.map(({ group }) => filterGroups.indexOf(group));
    expect(groups).toEqual([...groups].sort());
    const params = [...moreFilterParams, "resource_types", "modified", "after", "before", "search", "sharing", "version",
      "viewMode", "folderId", "sort", "folders", "view", "offset", "from", "selected", "tab"];
    expect(new Set(params).size).toBe(params.length);
  });
  it("offer the rule kinds the server takes, which no longer include value sets", () => {
    expect(ruleKinds).toEqual(["enumerated", "branch", "ontology", "reference", "intersection"]);
  });
});

describe("The request each filter builds", () => {
  const day = (year: number, month: number, date: number) => new Date(year, month - 1, date).toISOString();
  it.each<[string, MoreFilters, Record<string, string>]>([
    ["Owner", { owner: ["me"] }, { owned_by: "me" }],
    ["Owner, with another person", { owner: ["me", other] }, { owned_by: `me,${other}` }],
    ["Created, by a preset", { created: { preset: "month" } },
      { created_after: day(2026, 12, 2), created_before: day(2027, 1, 1) }],
    ["Created, from a day", { created: { preset: "custom", after: "2026-12-01" } }, { created_after: day(2026, 12, 1) }],
    ["Created, between two days", { created: values.created },
      { created_after: day(2026, 12, 1), created_before: day(2027, 1, 1) }],
    ["Category", { category: { ids: [categories[0]!], all: false } }, { category_id: categories[0]! }],
    ["Category, in any of two", { category: { ids: categories, all: false } },
      { category_id: categories.join(","), category_match: "any" }],
    ["Category, in both", { category: values.category }, { category_id: categories.join(","), category_match: "all" }],
    ["Status", { status: "published" }, { publication_status: "bibo:published" }],
    ["Folder", { folder: folder1 }, { folder_id: base + folder1 }],
    ["Created by", { creator: [other] }, { created_by: other }],
    ["Version range", { versions: { from: "2.0", to: "3" } }, { min_version: "2.0", max_version: "3" }],
    ["Version range, open at the top", { versions: { from: "2.0", to: "" } }, { min_version: "2.0" }],
    ["Version range, open at the bottom", { versions: { from: "", to: "3" } }, { max_version: "3" }],
    ["OpenView", { openView: "true" }, { is_open: "true" }],
    ["OpenView, not enabled", { openView: "false" }, { is_open: "false" }],
    ["Search in", { searchIn: ["name", "identifier"] }, { q_fields: "name,identifier" }],
    ["Number of answers, at least", { answerCount: { from: "2", to: "" } }, { min_values: "2" }],
    ["Number of answers, at most", { answerCount: { from: "", to: "4" } }, { max_values: "4" }],
    ["Number of answers, between", { answerCount: values.answerCount }, { min_values: "2", max_values: "10" }],
    ["Number of answers, exactly", { answerCount: { from: "3", to: "3" } }, { value_count: "3" }],
    ["Vocabulary", { vocabulary: ["LOINC", "NCIT"] }, { term_source: "LOINC,NCIT" }],
    ["Datatype", { datatype: ["iri"] }, { datatype: "iri" }],
    ["Datatype, of two families", { datatype: ["temporal", "duration"] },
      { datatype: "xsd:date,xsd:time,xsd:dateTime,xsd:duration" }],
    ["Source", { source: ["fhir"] }, { source_system: "fhir" }],
    ["Rule kind", { rule: ["enumerated", "reference"] }, { rule_kind: "enumerated,reference" }],
    ["Template", { template: template1 }, { is_based_on: base + template1 }],
    ["Yes/No answer", { template: template1, yesNo: values.yesNo },
      {
        is_based_on: base + template1,
        boolean_path: "/Specimen/Frozen & /Specimen/a~1b c",
        boolean_answer: "true & unanswered",
      }],
  ])("%s", (_, more, expected) => expect(sent(more)).toEqual({ q: "*", ...expected }));

  it.each<[string, MoreFilters, string]>([
    ["one answer", { answer: { answers: ["Female"], any: false, whole: false } }, '[pv]"Female"'],
    ["a whole answer", { answer: { answers: ["Female"], any: false, whole: true } }, '[pv]="Female"'],
    ["all of the answers", { answer: { answers: ["Female", "Male"], any: false, whole: false } },
      '[pv]"Female" AND [pv]"Male"'],
    ["any of the answers", { answer: values.answer }, '([pv]="Female" OR [pv]="Male")'],
    ["a field and its value", { field: { from: "disease", to: "CRC" } }, '"disease":"CRC"'],
    ["a field with any value", { field: { from: "disease", to: "" } }, '"disease":*'],
    ["a value in any field", { field: { from: "", to: "CRC" } }, '*:"CRC"'],
    ["an answer and a field's value", { answer: { answers: ["Female"], any: false, whole: false }, field: values.field },
      '[pv]"Female" AND "disease":"CRC"'],
  ])("looks for %s in the query", (_, more, q) => expect(sent(more)).toEqual({ q }));

  it("joins the query to the words typed, which it keeps together and as they are", () => {
    const answer = { answers: ["Female"], any: false, whole: false };
    expect(sent({ answer }, { search: "gender OR sex" })["q"]).toBe('(gender OR sex) AND [pv]"Female"');
    expect(sent({ answer }, { search: " * " })["q"]).toBe('[pv]"Female"');
    expect(sent({ status: "draft" }, { search: "gender OR sex" })["q"]).toBe("gender OR sex");
  });
  it.each([
    ['5" nail', '[pv]"5\\" nail"', '"5\\" nail":"5\\" nail"'],
    ["a:b", '[pv]"a:b"', '"a\\:b":"a:b"'],
    ["x OR (y)", '[pv]"x OR (y)"', '"x OR (y)":"x OR (y)"'],
    ["[pv]x*", '[pv]"[pv]x*"', '"[pv]x*":"[pv]x*"'],
    ["a\\b", '[pv]"a\\\\b"', '"a\\\\b":"a\\\\b"'],
    // The answer syntax reads a backslash before the closing mark as text, so this one is written bare.
    ["a b\\", "[pv]a\\ b\\\\", '"a b\\\\":"a b\\\\"'],
  ])("quotes %s as one answer, one field name and one value", (text, answer, field) => {
    expect(sent({ answer: { answers: [text], any: false, whole: false } })["q"]).toBe(answer);
    expect(sent({ field: { from: text, to: text } })["q"]).toBe(field);
  });
  it("sends every datatype of the value constraint designer's families once", () => {
    const all = Object.values(datatypeFamilies).flat();
    expect(new Set(all).size).toBe(all.length);
    expect(sent({ datatype: datatypeFamilyNames })["datatype"]).toBe(all.join(","));
  });
});

describe("The filters in the page address", () => {
  it("come back as they were set, each alone and all that go together", () => {
    for (const id of ids) {
      const more: MoreFilters = { ...(id === "yesNo" ? { template: values.template } : {}), [id]: values[id] };
      expect(filtersFromParams(address({ more })).more, id).toEqual(more);
    }
    const { template: _t, yesNo: _y, ...together } = values;
    expect(filtersFromParams(address({ more: together })).more).toEqual(together);
  });
  it("keep the order they were set in, the answers of a template among them", () => {
    const more: MoreFilters = {
      field: values.field, template: values.template, owner: ["me"], yesNo: values.yesNo, category: values.category,
    };
    expect(Object.keys(filtersFromParams(address({ more })).more)).toEqual(Object.keys(more));
  });
  it.each(['a|b', "a\\", "\\|", "a,b", "a&b=c", "  a  b", "é", "日本", "😀", '"', "%20", "+"])(
    "carry the text %o whole",
    (text) => {
      const more: MoreFilters = {
        answer: { answers: [text.trim(), "Male"], any: false, whole: false },
        field: { from: text.trim(), to: text.trim() },
      };
      expect(filtersFromParams(new URLSearchParams(address({ more }).toString())).more).toEqual(more);
      expect(splitTexts(joinTexts([text, "", text]))).toEqual([text, "", text]);
    },
  );
  it("name no parameter of a filter that is not set", () => {
    const query = filterQuery({ types: [], more: { status: "draft" } });
    expect(query["publication_status"]).toBe("draft");
    for (const param of moreFilterParams) if (param !== "publication_status") expect(query[param], param).toBeNull();
  });
  it.each([
    "owned_by=someone", "created=never", "created=custom", "created=custom&created_after=2026-02-31",
    "created=custom&created_after=2026-02-02&created_before=2026-02-01", "category_id=biology", "category_id=",
    "publication_status=bibo:draft", "within=", "created_by=,", "version_range=2", "version_range=1-2-3",
    "version_range=3-2", "version_range=v1-", "version_range=-", "version_range=01-", "version_range=1.2.3.4-",
    "version_range=2147483648-", "is_open=yes", "q_fields=title", "answer=", "answer=%20|%20", "answer_count=0-",
    "answer_count=1.5-", "answer_count=9-2", "answer_count=-", "term_source=a%20b", "datatype=iriz", "source_system=umls",
    "rule_kind=value-set", "is_based_on=", "field=", "field=|", "boolean_answers=/a|true",
    `is_based_on=${template1}&boolean_answers=a|true`, `is_based_on=${template1}&boolean_answers=/a|maybe`,
  ])("ask for nothing the server would refuse: %s", (query) => {
    const { more } = filtersFromParams(new URLSearchParams(query));
    expect(more).toEqual(query.startsWith("is_based_on=" + template1) ? { template: template1 } : {});
  });
  it("accept five people including Me in each people filter and twenty categories", () => {
    const ids = Array.from({ length: 21 }, (_, n) => other.slice(0, -2) + String(n).padStart(2, "0"));
    const five = ["me", ...ids.slice(0, 4)];
    const six = [...five, ids[4]!];
    const categoryIds = ids.map((id) => "https://example.org/" + id);
    const more = { owner: five, creator: five, category: { ids: categoryIds.slice(0, 20), all: false } };
    expect(filtersFromParams(address({ more })).more).toEqual(more);
    for (const [kind, param] of [["owner", "owned_by"], ["creator", "created_by"]] as const) {
      expect(filterProblem(kind, five)).toBe("");
      expect(filterProblem(kind, six)).toBe("MoreFilters.Problem.TooLong");
      expect(filtersFromParams(new URLSearchParams({ [param]: six.join(",") })).more).toEqual({});
    }
    expect(filterProblem("category", { ids: categoryIds, all: false })).toBe("MoreFilters.Problem.TooLong");
  });
  it("leave out the second of two that do not go together", () => {
    expect(filtersFromParams(new URLSearchParams(`publication_status=draft&is_based_on=${template1}`)).more).toEqual({
      status: "draft",
    });
    expect(filtersFromParams(new URLSearchParams(`is_based_on=${template1}&publication_status=draft`)).more).toEqual({
      template: template1,
    });
    expect(filtersFromParams(new URLSearchParams(`is_based_on=${template1}&resource_types=field`)).more).toEqual({});
  });
});

describe("The rules between filters", () => {
  const withoutTemplate: MoreFilterId[] = ["status", "versions", "answerCount", "vocabulary", "datatype", "source", "rule"];
  it.each(withoutTemplate)("keeps %s and Template apart, each way round", (id) => {
    expect(unavailable(id, { template: "t" }, [])).toEqual({ filter: "template" });
    expect(unavailable("template", { owner: ["me"], [id]: values[id] }, [])).toEqual({ filter: id });
    expect(unavailable("yesNo", { [id]: values[id] }, [])).toEqual({ filter: id });
  });
  it("lets every other filter stand beside a template", () => {
    const beside = ids.filter((id) => !withoutTemplate.includes(id));
    for (const id of beside) expect(unavailable(id, { template: "t" }, ["instance"]), id).toBeUndefined();
  });
  it("offers Template beside instances alone", () => {
    expect(unavailable("template", {}, [])).toBeUndefined();
    expect(unavailable("template", {}, ["instance"])).toBeUndefined();
    expect(unavailable("template", {}, ["instance", "field"])).toEqual({ filter: "type" });
    expect(unavailable("yesNo", {}, ["field"])).toEqual({ filter: "type" });
  });
  it("offers the four filters the list of community folders takes", () => {
    expect(ids.filter((id) => !unavailable(id, {}, [], true))).toEqual(["category", "status", "answer", "field"]);
    expect(unavailable("owner", {}, [], true)).toEqual({ place: "community" });
  });
  it("clears the Yes/No answers with the template they belong to", () => {
    const set: MoreFilters = { template: template1, yesNo: values.yesNo };
    expect(withFilter(set, "template", undefined)).toEqual({});
    expect(withFilter(set, "template", template2)).toEqual({ template: template2 });
    expect(withFilter(set, "template", template1)).toEqual(set);
  });
  it("keeps a filter's place when its value changes, and puts a new one last", () => {
    const set: MoreFilters = { status: "draft", owner: ["me"] };
    expect(Object.keys(withFilter(set, "status", "published"))).toEqual(["status", "owner"]);
    expect(Object.keys(withFilter(set, "openView", "true"))).toEqual(["status", "owner", "openView"]);
    expect(Object.keys(withFilter(withFilter(set, "status", undefined), "status", "draft"))).toEqual(["owner", "status"]);
  });
  it("settles a value that says nothing as none", () => {
    expect(settled("owner", [])).toBeUndefined();
    expect(settled("created", { preset: "custom" })).toBeUndefined();
    expect(settled("category", { ids: [], all: true })).toBeUndefined();
    expect(settled("versions", { from: " ", to: "" })).toBeUndefined();
    expect(settled("answer", { answers: [" ", ""], any: true, whole: true })).toBeUndefined();
    expect(settled("yesNo", [])).toBeUndefined();
    expect(settled("searchIn", [])).toBeUndefined();
  });
  it("settles what was typed without the spaces around it, and a choice between one as none", () => {
    expect(settled("answer", { answers: [" Female ", "Female", ""], any: true, whole: false })).toEqual({
      answers: ["Female"], any: false, whole: false,
    });
    expect(settled("category", { ids: ["a"], all: true })).toEqual({ ids: ["a"], all: false });
    expect(settled("field", { from: " disease ", to: "" })).toEqual({ from: "disease", to: "" });
  });
  it.each<[MoreFilterId, unknown, string]>([
    ["versions", { from: "2", to: "2.1" }, ""],
    ["versions", { from: "2.1", to: "2" }, ""],
    ["versions", { from: "3", to: "2.9.9" }, "MoreFilters.Problem.VersionOrder"],
    ["versions", { from: "2.x", to: "" }, "MoreFilters.Problem.Version"],
    ["answerCount", { from: "", to: "0" }, "MoreFilters.Problem.Count"],
    ["answerCount", { from: "4", to: "2" }, "MoreFilters.Problem.CountOrder"],
    ["answerCount", { from: "4", to: "4" }, ""],
    ["created", { preset: "custom", after: "2026-02-02", before: "2026-02-01" }, "Filters.RangeOrder"],
    ["vocabulary", Array.from({ length: 21 }, (_, n) => "V" + n), "MoreFilters.Problem.TooLong"],
    ["yesNo", Array.from({ length: 11 }, (_, n) => ({ path: "/" + n, answer: "true" })), "MoreFilters.Problem.TooLong"],
  ])("judges %s as the server does: %o", (id, value, problem) =>
    expect(filterProblem(id, value as never)).toBe(problem));
});

describe("The filters inside a folder", () => {
  const folder: ListingPlace = { folder: folder1 };
  it("name the folder as soon as another is set, and not before", () => {
    expect(filtersInPlace({}, folder)).toEqual({});
    expect(filtersInPlace({ status: "draft" }, folder)).toEqual({ folder: folder1, status: "draft" });
    expect(filtersInPlace({ status: "draft" }, {})).toEqual({ status: "draft" });
  });
  it("search the folder, and list its own contents again once the last is cleared", () => {
    const set = changeInPlace({}, folder, "status", "draft");
    const at = { folderId: folder1 };
    expect(request(address({ more: set }, at)).pathname).toBe("/search");
    expect(sent(set, at)).toEqual({
      folder_id: base + folder1, publication_status: "bibo:draft",
    });
    const cleared = changeInPlace(set, folder, "status", undefined);
    expect(cleared).toEqual({});
    expect(request(address({ more: cleared }, at)).pathname).toMatch(/^\/folders\/.*\/contents$/);
  });
  it("look everywhere once the folder itself is cleared, until no other filter is left", () => {
    const wide = changeInPlace({ status: "draft" }, folder, "folder", undefined);
    expect(wide).toEqual({ status: "draft", folder: everywhere });
    expect(filtersInPlace(wide, folder)).toEqual({ status: "draft" });
    expect(sent(wide, { folderId: folder1 })).toEqual({ publication_status: "bibo:draft" });
    expect(changeInPlace(wide, folder, "status", undefined)).toEqual({});
  });
  it("can name another folder, or the same one again", () => {
    const other = changeInPlace({ status: "draft" }, folder, "folder", folder2);
    expect(filtersInPlace(other, folder)).toEqual({ status: "draft", folder: folder2 });
    expect(changeInPlace({ status: "draft" }, folder, "folder", folder1)).toEqual({ status: "draft" });
  });
  it("keep the folder's place among them when it changes, and put one set again last", () => {
    const order = (filters: MoreFilters) => Object.keys(filtersInPlace(filters, folder));
    const two: MoreFilters = { status: "draft", owner: ["me"] };
    expect(order(two)).toEqual(["folder", "status", "owner"]);
    expect(order(changeInPlace(two, folder, "folder", folder2))).toEqual(["folder", "status", "owner"]);
    const wide = changeInPlace({ status: "draft" }, folder, "folder", undefined);
    const later = changeInPlace(wide, folder, "owner", ["me"]);
    expect(order(later)).toEqual(["status", "owner"]);
    expect(order(changeInPlace(later, folder, "folder", folder2))).toEqual(["status", "owner", "folder"]);
    const set: MoreFilters = { status: "draft", folder: folder2, owner: ["me"] };
    expect(order(changeInPlace(set, folder, "folder", folder1))).toEqual(["status", "folder", "owner"]);
  });
  it("search Home where the address names no folder", () => {
    expect(listingPlace(new URLSearchParams(), home)).toEqual({ folder: homeFolder });
    expect(sent({ status: "draft" }, {})["folder_id"]).toBe(home);
  });
});

describe("The filters among the community folders", () => {
  const community: ListingPlace = { community: true };
  it("leave out those the list does not take, and keep them for the next page", () => {
    const set: MoreFilters = { owner: ["me"], status: "draft" };
    expect(filtersInPlace(set, community)).toEqual({ status: "draft" });
    expect(sent(set, { viewMode: "view-special-folders" })).toEqual({
      mode: "special-folders", publication_status: "bibo:draft",
    });
    expect(changeInPlace(set, community, "status", undefined)).toEqual({ owner: ["me"] });
  });
  it("drop one left out that does not go with the one being set", () => {
    expect(changeInPlace({ template: template1, owner: ["me"] }, community, "status", "draft")).toEqual({
      owner: ["me"], status: "draft",
    });
  });
});

describe("No request the filters build is one the server refuses", () => {
  /** What the server refuses, each rule confirmed by a request to a running one on 2026-12-31. */
  function refusal({ pathname, searchParams: query }: URL): string {
    const names = [...query.keys()];
    const beyond = (allowed: string[]) =>
      names.find((name) => !["sort", "limit", "offset", "resource_types", "modified_after", "modified_before", "version",
        ...allowed].includes(name)) ?? "";
    if (pathname.endsWith("/contents")) return beyond([]);
    if (query.get("mode") === "special-folders") return beyond(["mode", "q", "category_id", "category_match", "publication_status"]);
    if (query.has("is_based_on")) {
      const refused = ["datatype", "value_count", "min_values", "max_values", "term_source", "source_system", "rule_kind",
        "min_version", "max_version", "publication_status", "mode"].find((name) => query.has(name));
      if (refused) return refused;
      if (query.get("version") === "latest") return "version";
      if (query.has("resource_types") && query.get("resource_types") !== "instance") return "resource_types";
    } else if (query.has("boolean_path") || query.has("boolean_answer")) return "boolean_path";
    return query.has("value_count") && (query.has("min_values") || query.has("max_values")) ? "value_count" : "";
  }
  const places: Record<string, string>[] = [
    {}, { folderId: folder2 }, { search: "gender" }, { search: '"gender" OR sex*' }, { sharing: "shared-with-me" },
    { viewMode: "view-special-folders" }, { viewMode: "view-special-folders", search: "gender" },
  ];
  const kinds: ResourceType[][] = [[], ["instance"], ["template", "value-constraint"]];

  it("with any three filters a person can set, in any order, on any page", () => {
    let requests = 0;
    for (const at of places)
      for (const types of kinds)
        for (const version of ["all", "latest"]) {
          const place = listingPlace(new URLSearchParams(at), home);
          const extend = (more: MoreFilters, depth: number) => {
            if (!depth) return;
            for (const id of ids) {
              const shown = filtersInPlace(more, place);
              if (shown[id] !== undefined || unavailable(id, shown, types, place.community)) continue;
              // The menu asks for a template before the filter that needs one.
              const ready = id === "yesNo" && shown.template === undefined
                ? changeInPlace(more, place, "template", values.template) : more;
              const next = changeInPlace(ready, place, id, values[id]);
              const params = address({ types, more: next }, { ...at, version });
              const url = request(params);
              const problem = refusal(url);
              if (problem) expect.fail(`${problem} in ${url.search}`);
              const read = filtersFromParams(params).more;
              if (JSON.stringify(read) !== JSON.stringify(next)) expect(read).toEqual(next);
              requests++;
              extend(next, depth - 1);
            }
          };
          extend({}, types.length ? 2 : 3);
        }
    expect(requests).toBeGreaterThan(10_000);
    // It takes about a second alone, and several where other suites run beside it.
  }, 30_000);
  it("with an address that names any two filters, whatever page it opens", () => {
    for (const at of places)
      for (const types of kinds)
        for (const a of ids)
          for (const b of ids) {
            const params = new URLSearchParams({
              ...at, ...(types.length ? { resource_types: types.join(",") } : {}), version: "latest",
              ...moreFilterQuery({ [a]: values[a] }), ...moreFilterQuery({ [b]: values[b] }),
            });
            const url = request(params);
            if (refusal(url)) expect.fail(`${refusal(url)} in ${url.search} for ${params}`);
          }
  });
});
