import { describe, expect, it } from "vitest";
import type { CeeJsonObject } from "cedar-embeddable-editor";
import { MetadataState, metadataLocation } from "./metadata-state";
import { defined } from "../testing/defined";
import { ExactDecimal } from "./json-policy";

const template: CeeJsonObject = {
  properties: {
    Title: { "schema:name": "Title" },
    Notes: { type: "array", items: { _ui: { inputType: "textfield" } } },
    Colours: { type: "array", items: { _ui: { inputType: "checkbox" } } },
    Shapes: { type: "array", items: { _ui: { inputType: "list" } } },
    Unrepeated: { type: "object", items: { properties: {} } },
    Address: { properties: { Street: { "schema:name": "Street" } } },
    "": { "schema:name": "Unnamed" },
  },
};

describe("Metadata problem locations", () => {
  it("finds a field from its instance pointer", () => {
    expect(metadataLocation(template, "/Title")).toEqual({
      path: ["Title"],
      occurrences: [],
    });
    expect(metadataLocation(template, "/Address/Street")).toEqual({
      path: ["Address", "Street"],
      occurrences: [],
    });
  });
  it("records the entry of a repeated field, except for a checkbox or a list", () => {
    expect(metadataLocation(template, "/Notes/2")).toEqual({
      path: ["Notes"],
      occurrences: [2],
    });
    expect(metadataLocation(template, "/Notes/12")).toEqual({
      path: ["Notes"],
      occurrences: [12],
    });
    expect(metadataLocation(template, "/Notes")).toEqual({
      path: ["Notes"],
      occurrences: [],
    });
    expect(metadataLocation(template, "/Colours/1")).toEqual({
      path: ["Colours"],
      occurrences: [],
    });
    expect(metadataLocation(template, "/Shapes/1")).toEqual({
      path: ["Shapes"],
      occurrences: [],
    });
  });
  it("refuses an entry index that is not a plain number", () => {
    expect(metadataLocation(template, "/Notes/01")).toBeUndefined();
    expect(metadataLocation(template, "/Notes/x")).toBeUndefined();
  });
  it("treats only an array declaration as repeated", () => {
    expect(metadataLocation(template, "/Unrepeated/0")).toBeUndefined();
  });
  it.each(["@id", "@value", "@type", "@language", "rdfs:label"])(
    "assigns a %s annotation to its field",
    (annotation) => {
      expect(metadataLocation(template, "/Notes/0/" + annotation)).toEqual({
        path: ["Notes"],
        occurrences: [0],
      });
      expect(metadataLocation(template, "/Title/" + annotation)).toEqual({
        path: ["Title"],
        occurrences: [],
      });
    },
  );
  it("assigns an annotation only in the last place", () => {
    expect(metadataLocation(template, "/Title/@value/more")).toBeUndefined();
  });
  it.each([
    ["a value that is not text", 5],
    ["a relative pointer", "xTitle"],
    ["the root pointer", "/"],
    ["an invalid escape", "/Ti~2tle"],
    ["an undeclared field", "/Missing"],
  ])("refuses %s", (_name, location) => {
    expect(metadataLocation(template, location)).toBeUndefined();
  });
  it("refuses a pointer into properties that are not an object", () => {
    expect(
      metadataLocation({ properties: "Title" }, "/0"),
    ).toBeUndefined();
  });
});

describe("Metadata report", () => {
  const state = () => new MetadataState();
  const report = {
    isValid: true,
    requiredFieldValueCount: 0,
    nonNullRequiredFieldValueCount: 0,
  };
  const problem = { code: "maxLength", path: ["Title"], message: "Too long" };

  it("starts without a report or a failed load", () => {
    const s = state();
    expect(s.quality()).toBeNull();
    expect(s.loadFailed()).toBe(false);
  });
  it("accepts a report without problems", () => {
    const s = state();
    s.observe(report, "k");
    expect(s.quality()).toMatchObject({
      isValid: true,
      canSave: true,
      problems: [],
    });
  });
  it("carries a pending validation", () => {
    const s = state();
    s.observe({ ...report, pendingValidation: true }, "k");
    expect(s.quality()?.pendingValidation).toBe(true);
  });
  it("replaces an unreadable report with one blocking problem", () => {
    const s = state();
    s.observe("valid", "k");
    expect(s.quality()).toEqual({
      valid: false,
      isValid: false,
      requiredFieldValueCount: 0,
      nonNullRequiredFieldValueCount: 0,
      canSave: false,
      structurallyValid: false,
      problems: [
        {
          code: "reportUnavailable",
          severity: "error",
          path: [],
          occurrences: [],
          field: "",
          inputType: null,
          message: "",
        },
      ],
    });
  });
  it.each([
    ["a code that is not text", { code: 3 }],
    ["a display message that is not text", { displayMessage: 3 }],
    ["a path part that is not text", { path: ["Title", 0] }],
    ["a negative occurrence", { occurrences: [-1] }],
    ["a fractional occurrence", { occurrences: [0.5] }],
  ])("treats a problem with %s as an unreadable report", (_name, change) => {
    const s = state();
    s.observe({ ...report, problems: [{ ...problem, ...change }] }, "k");
    expect(s.quality()?.problems.map((p) => p.code)).toEqual([
      "reportUnavailable",
    ]);
  });
  it("accepts a problem at the first occurrence with a display message", () => {
    const s = state();
    s.observe(
      {
        ...report,
        problems: [
          { ...problem, occurrences: [0], displayMessage: "Shorten it" },
        ],
      },
      "k",
    );
    expect(s.quality()?.problems).toEqual([
      {
        ...problem,
        occurrences: [0],
        field: "",
        inputType: null,
        displayMessage: "Shorten it",
        severity: "warning",
      },
    ]);
  });
  it("keeps an exact number a problem carries, as its own copy", () => {
    const s = state();
    const value = ExactDecimal.forValue("12345678901234567890.5");
    s.observe({ ...report, problems: [{ ...problem, value }] }, "k");
    const kept = defined(s.quality(), "quality report").problems[0]?.value;
    expect(ExactDecimal.isExact(kept)).toBe(true);
    expect(String(kept)).toBe(String(value));
    expect(kept).not.toBe(value);
  });
  it("leaves out a problem value that is not JSON and keeps the report", () => {
    const s = state();
    s.observe({ ...report, problems: [{ ...problem, value: () => 1 }] }, "k");
    const problems = defined(s.quality(), "quality report").problems;
    expect(problems.map((p) => p.code)).toEqual(["maxLength"]);
    expect(problems[0]).not.toHaveProperty("value");
  });
  it("gives the fields an older component leaves out their empty values", () => {
    const s = state();
    s.observe({ isValid: false, problems: [{ code: "required", path: ["Title"] }] }, "k");
    expect(s.quality()).toMatchObject({
      requiredFieldValueCount: 0,
      nonNullRequiredFieldValueCount: 0,
      problems: [
        { code: "required", path: ["Title"], occurrences: [], field: "", inputType: null, message: "" },
      ],
    });
  });
  it("keeps a component's verdict that the draft is structurally invalid", () => {
    const s = state();
    s.observe({ ...report, structurallyValid: false }, "k");
    expect(s.quality()?.structurallyValid).toBe(false);
    expect(s.quality()?.canSave).toBe(false);
    s.observe(report, "k");
    expect(s.quality()?.structurallyValid).toBe(true);
    expect(s.quality()?.canSave).toBe(true);
  });
});

describe("Server validation findings", () => {
  const report = {
    isValid: true,
    requiredFieldValueCount: 0,
    nonNullRequiredFieldValueCount: 0,
  };
  const observed = () => {
    const s = new MetadataState();
    s.observe(report, "k");
    return s;
  };
  const server = (s: MetadataState) =>
    defined(s.quality(), "quality report").problems.filter((p) => p.origin === "server");

  it("classifies each finding and places it on its field", () => {
    const s = observed();
    s.reject(
      {
        findings: [
          { code: "maxLength", message: "Too long", path: "/Notes/1/@value" },
          { code: "unknownRule", message: "Broken", path: "/Elsewhere" },
        ],
      },
      "k",
      template,
    );
    expect(server(s)).toEqual([
      {
        code: "maxLength",
        category: "constraint",
        blocksSave: false,
        severity: "warning",
        origin: "server",
        path: ["Notes"],
        occurrences: [1],
        field: "/Notes/1/@value",
        inputType: null,
        message: "Too long",
      },
      {
        code: "unknownRule",
        category: "structural",
        blocksSave: true,
        severity: "error",
        origin: "server",
        path: [],
        occurrences: [],
        field: "/Elsewhere",
        inputType: null,
        message: "Broken",
      },
    ]);
    expect(s.quality()?.canSave).toBe(false);
  });
  it("skips findings it cannot read and those that passed", () => {
    const s = observed();
    s.reject(
      {
        findings: [
          null,
          { code: 1, message: "m", path: "/Title" },
          { code: "maxLength", message: 1, path: "/Title" },
          { code: "maxLength", message: "m", path: 1 },
          {
            code: "maxLength",
            message: "m",
            path: "/Title",
            verificationStatus: "passed",
          },
        ],
      },
      "k",
      template,
    );
    expect(server(s)).toEqual([]);
  });
  it("reads an older server's errors and warnings when no finding is readable", () => {
    for (const findings of [undefined, []]) {
      const s = observed();
      s.reject(
        {
          findings,
          errors: [
            null,
            { message: 5 },
            { message: "Missing", location: "/Notes/3" },
          ],
          warnings: [{ message: "Odd", location: 7 }],
        },
        "k",
        template,
      );
      expect(server(s)).toEqual([
        {
          code: "serverValidation",
          severity: "error",
          origin: "server",
          path: ["Notes"],
          occurrences: [3],
          field: "/Notes/3",
          inputType: null,
          message: "Missing",
        },
        {
          code: "serverValidation",
          severity: "warning",
          origin: "server",
          path: [],
          occurrences: [],
          field: "",
          inputType: null,
          message: "Odd",
        },
      ]);
    }
  });
  it("does not repeat an error that a finding already reports", () => {
    const s = observed();
    s.reject(
      {
        findings: [{ code: "maxLength", message: "Too long", path: "/Title" }],
        errors: [{ message: "Too long", location: "/Title" }],
      },
      "k",
      template,
    );
    expect(server(s).map((p) => p.code)).toEqual(["maxLength"]);
  });
});
