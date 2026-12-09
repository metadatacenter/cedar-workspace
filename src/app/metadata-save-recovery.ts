import { strongEtag } from "./backend.service";
import { ExactDecimal, JsonSourcePolicy, canonicalJson } from "./json-policy";
import type {CeeJsonObject} from "cedar-embeddable-editor";

// Conditional writes treat the server's compressed representations as the same revision.
export function sameStoredRevision(expected: string, actual: string | null): boolean {
  const a = strongEtag(expected);
  const b = strongEtag(actual);
  if (!a || !b) return false;
  if (a === b) return true;
  const revision = (tag: string) => tag.match(/^"([0-9]+)(?:-resource-record)?(?:--gzip)*"$/)?.[1];
  const saved = revision(a);
  return saved !== undefined && saved === revision(b);
}
const object = (value: unknown): value is CeeJsonObject => !!value && typeof value === "object" && !Array.isArray(value) && !ExactDecimal.isExact(value);
// The server stamps the four provenance properties on every write. It keeps the stored creation
// provenance whatever a write sends, and an instance never saved, such as one created on this
// page, writes it as null. None of them says what the instance holds.
function contentKey(document: CeeJsonObject) {
  const content = JsonSourcePolicy.clone(document);
  delete content["pav:createdOn"];
  delete content["pav:createdBy"];
  delete content["pav:lastUpdatedOn"];
  delete content["oslc:modifiedBy"];
  return canonicalJson(content);
}
// Only an element definition authorizes an assigned instance identity. Term IRIs,
// existing element IDs, annotations, order and unknown content compare exactly.
function bindNewElementIds(submitted: CeeJsonObject, stored: CeeJsonObject, schema: CeeJsonObject) {
  const properties = schema["properties"];
  if (!object(properties)) return;
  for (const [key, property] of Object.entries(properties)) {
    if (!object(property)) continue;
    const definition = object(property["items"]) ? property["items"] : property;
    const types = Array.isArray(definition["@type"]) ? definition["@type"] : [definition["@type"]];
    if (!types.includes("https://schema.metadatacenter.org/core/TemplateElement")) continue;
    const before = Array.isArray(submitted[key]) ? submitted[key] : [submitted[key]];
    const after = Array.isArray(stored[key]) ? stored[key] : [stored[key]];
    before.forEach((entry, index) => {
      const saved = after[index];
      if (!object(entry) || !object(saved)) return;
      if (!entry["@id"] && typeof saved["@id"] === "string") entry["@id"] = saved["@id"];
      bindNewElementIds(entry, saved, definition);
    });
  }
}
/**
 * What an identity a create was sent under holds, read after the outcome of that create was lost.
 * "saved" is the instance the last attempt submitted. "changed" is an instance this page created
 * under the identity with other values, such as an earlier attempt that committed after a later one
 * was sent. "unresolved" is anything that is not this page's instance of this template.
 */
export function metadataCreateOutcome(
  creation: {id: string; attempt?: {submitted: CeeJsonObject}},
  latest: {data: CeeJsonObject; etag: string | null}, template: CeeJsonObject,
): "saved" | "changed" | "unresolved" {
  if (!latest.etag || !object(latest.data) || latest.data["@id"] !== creation.id ||
    latest.data["schema:isBasedOn"] !== template["@id"]) return "unresolved";
  if (!creation.attempt) return "changed";
  // The server mints the identities of new elements. Anything else that differs, provenance aside,
  // makes the stored instance another one than this attempt sent.
  const submitted = JsonSourcePolicy.clone(creation.attempt.submitted);
  bindNewElementIds(submitted, latest.data, template);
  return contentKey(submitted) === contentKey(latest.data) ? "saved" : "changed";
}
export function metadataUpdateOutcome(
  pending: {opened: CeeJsonObject; submitted: CeeJsonObject; etag: string},
  latest: {data: CeeJsonObject; etag: string | null}, template: CeeJsonObject,
): "unchanged" | "saved" | "unresolved" {
  if (!latest.etag || !object(latest.data) || !pending.opened["@id"] || latest.data["@id"] !== pending.opened["@id"]) return "unresolved";
  if (sameStoredRevision(pending.etag, latest.etag)) return contentKey(pending.opened) === contentKey(latest.data) ? "unchanged" : "unresolved";
  const submitted = JsonSourcePolicy.clone(pending.submitted);
  bindNewElementIds(submitted, latest.data, template);
  return contentKey(submitted) === contentKey(latest.data) ? "saved" : "unresolved";
}
