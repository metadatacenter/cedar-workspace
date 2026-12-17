import type {CeeJsonObject} from "cedar-embeddable-editor";
import {expect, it} from "vitest";
import {canonicalJson, JsonSourcePolicy, parseJson} from "./json-policy";
import {metadataUpdateOutcome} from "./metadata-save-recovery";
import {ceeJsonObject} from "../testing/json-object";
import {MetadataDraft, MetadataDraftStore, metadataDraftScope} from "./metadata-draft";

const source = '{"@id":"item","N":{"@value":9007199254740993},"D":{"@value":0.10000000000000001}}';
it("preserves numbers through cloning, canonical comparison and save recovery", () => {
  const data = parseJson<CeeJsonObject>(source);
  expect(JsonSourcePolicy.stringify(JsonSourcePolicy.clone(data))).toBe(source);
  expect(canonicalJson(data)).toBe(canonicalJson({...data, N: data["N"]}));
  expect(canonicalJson(data)).not.toBe(canonicalJson(JSON.parse(source)));
  const pending = {opened: {"@id": "item"}, submitted: data, etag: '"1"'};
  expect(metadataUpdateOutcome(pending, {data: JsonSourcePolicy.clone(data), etag: '"2"'}, {})).toBe("saved");
  expect(metadataUpdateOutcome(pending, {data: ceeJsonObject(JSON.parse(source), "parsed document"), etag: '"2"'}, {})).toBe("unresolved");
});
it("stores a recovery draft with numeric JSON tokens intact", () => {
  const scope = metadataDraftScope("api", "u", "edit", "item", "");
  const store = new MetadataDraftStore(scope, sessionStorage);
  const data = parseJson<CeeJsonObject>(source);
  const value: MetadataDraft = {format: "cedar-workspace-draft", version: 1, scope,
    draft: {format: "cedar-cee-draft", version: 1, template: {}, metadata: {}, drafts: []},
    name: "name", baseline: source, baselineName: "name", saved: data,
    etag: '"1"', reloadRequired: false, uncertainCreation: false};
  store.write(value);
  expect(JsonSourcePolicy.stringify(store.read()?.saved)).toBe(source);
  store.clear();
});
it("allows complete HTTP JSON values and rejects duplicates and trailing syntax", () => {
  for (const value of [[], null, "text", true, 2]) expect(parseJson(JSON.stringify(value))).toEqual(value);
  for (const value of ['1,"extra":2', '{"a":1,"\\u0061":2}', '{} {}', '[1,]'])
    expect(() => parseJson(value)).toThrow();
  expect(canonicalJson({"é": 1})).not.toBe(canonicalJson({"é": 1}));
});
it("orders object keys at every depth and keeps array order and exact numbers", () => {
  const exact = parseJson<{ n: unknown }>('{"n":0.10000000000000001}').n;
  expect(canonicalJson({ c: 1, a: { z: 1, y: [3, { b: 1, a: 2 }] }, b: exact })).toBe(
    '{"a":{"y":[3,{"a":2,"b":1}],"z":1},"b":0.10000000000000001,"c":1}',
  );
  expect(canonicalJson({ d: 4, c: 3, b: 2, a: 1 })).toBe('{"a":1,"b":2,"c":3,"d":4}');
  expect(canonicalJson({ a: 1, d: 4, b: 2, c: 3 })).toBe('{"a":1,"b":2,"c":3,"d":4}');
  expect(canonicalJson([2, 1])).toBe("[2,1]");
  expect(canonicalJson(undefined)).toBe("undefined");
});

it("keeps No, Yes and cleared occurrences distinct through save recovery", () => {
  const literal = (value: boolean | null) => ({"@type": "xsd:boolean", "@value": value});
  const record = (middle: boolean | null) => parseJson<CeeJsonObject>(JSON.stringify({
    "@id": "item", Samples: [false, middle, false].map(value => ({Frozen: literal(value)})),
    Text: {"@value": "false"}, Number: {"@value": 0}
  }));
  const opened = record(true);
  const submitted = record(null);
  const pending = {opened, submitted, etag: '"1"'};
  const saved = JsonSourcePolicy.clone(submitted);
  expect(JSON.parse(JsonSourcePolicy.stringify(saved))).toEqual(submitted);
  expect(metadataUpdateOutcome(pending, {data: saved, etag: '"2"'}, {})).toBe("saved");
  expect(metadataUpdateOutcome(pending, {data: record(false), etag: '"2"'}, {})).toBe("unresolved");
  expect(canonicalJson(opened)).not.toBe(canonicalJson(submitted));
});
