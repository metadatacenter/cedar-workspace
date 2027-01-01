import { describe, expect, it } from "vitest";
import { pathName, yesNoFields } from "./yes-no-fields";

const core = "https://schema.metadatacenter.org/core/";
const field = (name: string, part: Record<string, unknown> = {}) => ({
  "@type": core + "TemplateField",
  "schema:name": name,
  _ui: { inputType: "boolean" },
  _valueConstraints: { booleanType: "xsd:boolean" },
  properties: { "@value": { type: ["boolean", "null"] } },
  ...part,
});
const holder = (kind: string, name: string, children: Record<string, unknown>, ui: Record<string, unknown> = {}) => ({
  "@type": core + kind,
  "schema:name": name,
  _ui: { order: Object.keys(children), ...ui },
  properties: { "@context": { type: "object" }, ...children },
});
const many = (child: unknown) => ({ type: "array", minItems: 0, items: child });

describe("The Yes/No fields of a template", () => {
  it("are found at every depth, with the path the server takes and the names on the way", () => {
    const template = holder("Template", "Study", {
      Consent: field("Consent"),
      Samples: many(holder("TemplateElement", "Samples", { "a/b~c": many(field("Frozen")), Note: { "@type": core + "TemplateField" } })),
    });
    expect(yesNoFields(template)).toEqual([
      { path: "/Consent", names: ["Consent"] },
      { path: "/Samples/a~1b~0c", names: ["Samples", "Frozen"] },
    ]);
  });
  it("stand in the template's order, with any it does not order last", () => {
    const template = holder("Template", "Study", { A: field("A"), B: field("B"), C: field("C") }, { order: ["C", "A"] });
    expect(yesNoFields(template).map(({ path }) => path)).toEqual(["/C", "/A", "/B"]);
  });
  it("take the name the metadata editor shows", () => {
    const template = holder(
      "Template", "Study",
      { a: field("Own"), b: field("Own", { "skos:prefLabel": "Preferred" }), c: field("Own"), d: field("") },
      { propertyLabels: { a: "Given", b: "b", c: "Own" } },
    );
    expect(yesNoFields(template).map(({ names }) => names[0])).toEqual(["Given", "Preferred", "Own", "d"]);
  });
  it("leave out a field whose answer is not stored as true or false", () => {
    const template = holder("Template", "Study", {
      text: field("text", { _ui: { inputType: "textfield" } }),
      string: field("string", { properties: { "@value": { type: ["string", "null"] } } }),
      other: field("other", { _valueConstraints: { booleanType: "xsd:string" } }),
      plain: field("plain", { _valueConstraints: {}, properties: { "@value": { type: "boolean" } } }),
    });
    expect(yesNoFields(template).map(({ path }) => path)).toEqual(["/plain"]);
  });
  it.each([null, "template", {}, { properties: null }, { properties: { a: null, b: "x" } }])(
    "are none in what is no template: %o",
    (template) => expect(yesNoFields(template)).toEqual([]),
  );
  it("are named by the end of a path when nothing else is known", () => {
    expect(pathName("/Samples/a~1b~0c")).toBe("a/b~c");
  });
});
