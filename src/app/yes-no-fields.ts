import { record } from "./access-validation";

/** A Yes/No field of a template: where it is, and the names on the way to it. */
export interface YesNoField {
  /** A JSON Pointer from the instance to the field, without the positions of repeated elements. */
  path: string;
  names: string[];
}
const TYPES = "https://schema.metadatacenter.org/core/";
const held = (holder: unknown, key: string) => (record(holder) ? holder[key] : undefined);
const text = (value: unknown) => (typeof value === "string" && value.trim() ? value : undefined);

/** Whether a field stores true or false, which is what the server compares a Yes/No answer with. */
function storesBoolean(field: Record<string, unknown>): boolean {
  const datatype = held(field["_valueConstraints"], "booleanType");
  const value = held(held(field["properties"], "@value"), "type");
  const kinds: unknown[] = Array.isArray(value) ? value : [value];
  return (
    held(field["_ui"], "inputType") === "boolean" &&
    (datatype === undefined || datatype === "xsd:boolean" || datatype === "http://www.w3.org/2001/XMLSchema#boolean") &&
    kinds.includes("boolean") &&
    kinds.every((kind) => kind === "boolean" || kind === "null")
  );
}
/** A child's name as the metadata editor shows it. */
function childName(parent: Record<string, unknown>, child: Record<string, unknown>, key: string): string {
  const given = text(held(held(parent["_ui"], "propertyLabels"), key));
  const own = text(child["schema:name"]);
  if (given && given !== key && given !== own) return given;
  return text(child["skos:prefLabel"]) ?? own ?? given ?? key;
}
/** The Yes/No fields of a template, in the order the template shows them. */
export function yesNoFields(template: unknown): YesNoField[] {
  const fields: YesNoField[] = [];
  const walk = (holder: Record<string, unknown>, path: string, names: string[]) => {
    const order = held(holder["_ui"], "order");
    const properties = held(holder, "properties");
    if (!record(properties)) return;
    const keys = Array.isArray(order) ? order.filter((key): key is string => typeof key === "string") : [];
    for (const key of new Set([...keys, ...Object.keys(properties)])) {
      const property = held(properties, key);
      const child = held(property, "type") === "array" ? held(property, "items") : property;
      if (!record(child)) continue;
      const kind = child["@type"];
      const at = `${path}/${key.replace(/~/g, "~0").replace(/\//g, "~1")}`;
      const through = [...names, childName(holder, child, key)];
      if (kind === TYPES + "TemplateElement") walk(child, at, through);
      else if (kind === TYPES + "TemplateField" && storesBoolean(child)) fields.push({ path: at, names: through });
    }
  };
  if (record(template)) walk(template, "", []);
  return fields;
}
/** The last name of a path, for a field whose template cannot be read. */
export const pathName = (path: string) =>
  path.slice(path.lastIndexOf("/") + 1).replace(/~1/g, "/").replace(/~0/g, "~");
