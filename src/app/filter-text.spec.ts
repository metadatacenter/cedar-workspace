import { TestBed } from "@angular/core/testing";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { Backend } from "./backend.service";
import { FilterDirectory } from "./filter-directory";
import { FilterText } from "./filter-text";
import { type MoreFilterId, type MoreFilters, moreFilters } from "./more-filters";

const other = "f41d7e08-6297-493d-9a60-787268075e33";
const specimen = {
  "@id": "templates/specimen",
  "schema:name": "Clinical Study",
  "pav:version": "1.0.0",
  _ui: { order: ["Samples"] },
  properties: {
    Samples: {
      "@type": "https://schema.metadatacenter.org/core/TemplateElement",
      "schema:name": "Samples",
      _ui: { order: ["Frozen", "Consent"] },
      properties: Object.fromEntries(
        ["Frozen", "Consent"].map((name) => [
          name,
          {
            "@type": "https://schema.metadatacenter.org/core/TemplateField",
            "schema:name": name,
            _ui: { inputType: "boolean" },
            properties: { "@value": { type: ["boolean", "null"] } },
          },
        ]),
      ),
    },
  },
};
const request = vi.fn(async (path: string) => {
  if (path.startsWith("/templates/")) return { data: specimen, etag: null };
  throw new Error("Unexpected request " + path);
});
function setup() {
  TestBed.configureTestingModule({
    providers: [{ provide: Backend, useValue: { request, profile: { "@id": "me", homeFolderId: "folders/home" } } }],
  });
  const directory = TestBed.inject(FilterDirectory);
  directory.learn("person", other, "Test User 2");
  directory.learn("category", "lab", "Laboratories");
  directory.learn("category", "vital", "Vital Signs");
  directory.learn("folder", "folders/hubmap", "HuBMAP");
  directory.learn("template", "templates/clinical", "Clinical Study");
  directory.learn("template", "templates/datacite", "DataCite V4.4");
  return { directory, text: TestBed.inject(FilterText) };
}

/** Every filter's name and chips, worded as the approved design words them. */
const design: [MoreFilterId, string, [MoreFilters, string][]][] = [
  ["created", "Created", [
    [{ created: { preset: "month" } }, "Created: Last 30 days"],
    [{ created: { preset: "custom", after: "2026-12-01" } }, "Created: From 1 Dec 2026"],
    [{ created: { preset: "custom", after: "2026-12-01", before: "2026-12-31" } }, "Created: 1 Dec 2026 – 31 Dec 2026"],
  ]],
  ["category", "Category", [
    [{ category: { ids: ["lab"], all: false } }, "Category: Laboratories"],
    [{ category: { ids: ["lab", "vital"], all: false } }, "Category: Laboratories or Vital Signs"],
    [{ category: { ids: ["lab", "vital"], all: true } }, "Category: Laboratories and Vital Signs"],
  ]],
  ["status", "Status", [[{ status: "draft" }, "Draft"], [{ status: "published" }, "Published"]]],
  ["folder", "Folder", [
    [{ folder: "folders/hubmap" }, "Folder: HuBMAP"],
    [{ folder: "folders/home" }, "Folder: Home"],
  ]],
  ["versions", "Version range", [
    [{ versions: { from: "2.0", to: "3" } }, "Version 2.0 to 3"],
    [{ versions: { from: "2.0", to: "" } }, "Version 2.0 or later"],
    [{ versions: { from: "", to: "3" } }, "Version 3 or earlier"],
  ]],
  ["openView", "OpenView", [
    [{ openView: "true" }, "OpenView enabled"],
    [{ openView: "false" }, "OpenView not enabled"],
  ]],
  ["searchIn", "Search in", [
    [{ searchIn: ["name"] }, "Search in: Name"],
    [{ searchIn: ["name", "identifier"] }, "Search in: Name, Identifier"],
  ]],
  ["owner", "Owner", [
    [{ owner: ["me"] }, "Owner: Me"],
    [{ owner: [other] }, "Owner: Test User 2"],
    [{ owner: ["me", other] }, "Owner: Me, Test User 2"],
  ]],
  ["creator", "Created by", [
    [{ creator: ["me"] }, "Created by: Me"],
    [{ creator: [other] }, "Created by: Test User 2"],
  ]],
  ["answer", "Answer", [
    [{ answer: { answers: ["Female"], any: false, whole: false } }, "Answer: Female"],
    [{ answer: { answers: ["Female", "Male"], any: false, whole: false } }, "Answer: Female and Male"],
    [{ answer: { answers: ["Female", "Male"], any: true, whole: false } }, "Answer: Female or Male"],
  ]],
  ["answerCount", "Number of answers", [
    [{ answerCount: { from: "", to: "4" } }, "Up to 4 answers"],
    [{ answerCount: { from: "2", to: "" } }, "At least 2 answers"],
    [{ answerCount: { from: "2", to: "10" } }, "2 to 10 answers"],
    [{ answerCount: { from: "3", to: "3" } }, "Exactly 3 answers"],
    [{ answerCount: { from: "1", to: "1" } }, "Exactly 1 answer"],
    [{ answerCount: { from: "", to: "1" } }, "Up to 1 answer"],
  ]],
  ["vocabulary", "Vocabulary", [
    [{ vocabulary: ["LOINC"] }, "Vocabulary: LOINC"],
    [{ vocabulary: ["LOINC", "NCIT"] }, "Vocabulary: LOINC, NCIT"],
  ]],
  ["datatype", "Datatype", [
    [{ datatype: ["iri"] }, "Datatype: Controlled term"],
    [{ datatype: ["numeric", "temporal"] }, "Datatype: Numeric, Temporal"],
  ]],
  ["source", "Source", [
    [{ source: ["fhir"] }, "Source: FHIR"],
    [{ source: ["bioportal", "fhir"] }, "Source: BioPortal, FHIR"],
  ]],
  ["rule", "Rule kind", [
    [{ rule: ["enumerated"] }, "Rule: Listed terms"],
    [{ rule: ["branch", "ontology"] }, "Rule: Branch, Ontology"],
  ]],
  ["template", "Template", [
    [{ template: "templates/clinical" }, "Template: Clinical Study"],
    [{ template: "templates/datacite" }, "Template: DataCite V4.4"],
  ]],
  ["field", "Field value", [
    [{ field: { from: "disease", to: "CRC" } }, "Field disease: CRC"],
    [{ field: { from: "disease", to: "" } }, "Has field disease"],
    [{ field: { from: "", to: "CRC" } }, "Any field: CRC"],
  ]],
  ["yesNo", "Yes/No answer", [
    [{ template: "templates/specimen", yesNo: [{ path: "/Samples/Frozen", answer: "true" }] }, "Frozen: Yes"],
    [{ template: "templates/specimen", yesNo: [
      { path: "/Samples/Frozen", answer: "true" }, { path: "/Samples/Consent", answer: "answered" },
    ] }, "Frozen: Yes, Consent: Answered"],
  ]],
];

describe("What the chip of each filter says", () => {
  beforeEach(() => {
    request.mockClear();
  });

  it("names all 18 filters in the order of the design", () => {
    const { text } = setup();
    expect(moreFilters.map(({ id }) => id)).toEqual(design.map(([id]) => id));
    for (const [id, name] of design) expect(text.name(id)).toBe(name);
  });
  it.each(design.flatMap(([id, , chips]) => chips.map(([more, chip]) => [chip, id, more] as const)))(
    "%s",
    async (chip, id, more) => {
      const { text, directory } = setup();
      if (more.template === "templates/specimen") await directory.yesNo(more.template);
      expect(text.chip(id, more)).toBe(chip);
    },
  );
  it("names a field by its path until its template is read", () => {
    const { text } = setup();
    expect(text.chip("yesNo", { template: "t", yesNo: [{ path: "/a~1b/Is ~0x", answer: "unanswered" }] })).toBe(
      "Is ~x: Not answered",
    );
  });
  it("asks for the names it shows, and for none that it knows already", async () => {
    const { text, directory } = setup();
    const want = vi.spyOn(directory, "want").mockImplementation(() => undefined);
    text.want({
      owner: ["me", other], creator: ["me"], category: { ids: ["lab"], all: false },
      folder: "folders/home", template: "templates/t", status: "draft",
    });
    expect(want.mock.calls).toEqual([["person", other], ["category", "lab"], ["template", "templates/t"]]);
    want.mockClear();
    text.want({ folder: "folders/hubmap" });
    expect(want.mock.calls).toEqual([["folder", "folders/hubmap"]]);
  });
});
