import { type DateRange, rangeProblem, readRange, sendRange } from "./date-range";
import type { ResourceType } from "./resource";

/** The groups of the More filters menu, in its order. */
export const filterGroups = ["resource", "constraint", "instance"] as const;
export type FilterGroup = (typeof filterGroups)[number];

/**
 * The filters of the More filters menu, in its order. `first` marks the ones it lists before it is
 * asked for them all.
 */
export const moreFilters = [
  { id: "created", group: "resource", icon: "date", first: true },
  { id: "category", group: "resource", icon: "field-attribute-value", first: true },
  { id: "status", group: "resource", icon: "publish", first: true },
  { id: "folder", group: "resource", icon: "folder", first: true },
  { id: "versions", group: "resource", icon: "diverge", first: false },
  { id: "openView", group: "resource", icon: "globe", first: false },
  { id: "searchIn", group: "resource", icon: "search", first: false },
  { id: "owner", group: "resource", icon: "user", first: true },
  { id: "creator", group: "resource", icon: "user", first: false },
  { id: "answer", group: "constraint", icon: "singleChoiceList", first: true },
  { id: "answerCount", group: "constraint", icon: "number", first: true },
  { id: "vocabulary", group: "constraint", icon: "library", first: true },
  { id: "datatype", group: "constraint", icon: "code", first: false },
  { id: "source", group: "constraint", icon: "database", first: false },
  { id: "rule", group: "constraint", icon: "tuning", first: false },
  { id: "template", group: "instance", icon: "template", first: true },
  { id: "field", group: "instance", icon: "field-text", first: true },
  { id: "yesNo", group: "instance", icon: "boolean", first: false },
] as const satisfies readonly { id: string; group: FilterGroup; icon: string; first: boolean }[];
export type MoreFilterId = (typeof moreFilters)[number]["id"];

export const statuses = ["draft", "published"] as const;
export const openViewStates = ["true", "false"] as const;
export const searchFields = ["name", "description", "identifier"] as const;
export const sourceSystems = ["bioportal", "fhir", "comptox"] as const;
export const ruleKinds = ["enumerated", "branch", "ontology", "reference", "intersection"] as const;
export const yesNoAnswers = ["true", "false", "answered", "unanswered"] as const;
export type YesNoAnswer = (typeof yesNoAnswers)[number];
/** The families the value constraint designer sorts datatypes into, each with the datatypes it holds. */
export const datatypeFamilies = {
  iri: ["iri"],
  text: ["xsd:string"],
  numeric: ["decimal", "integer", "long", "int", "short", "byte", "double", "float"].map((name) => "xsd:" + name),
  temporal: ["xsd:date", "xsd:time", "xsd:dateTime"],
  duration: ["xsd:duration"],
  boolean: ["xsd:boolean"],
} as const satisfies Record<string, readonly string[]>;
export type DatatypeFamily = keyof typeof datatypeFamilies;
export const datatypeFamilyNames = Object.keys(datatypeFamilies) as DatatypeFamily[];

/** The current user, as the server and the address spell them. */
export const me = "me";
/** A Folder filter that looks everywhere, which is how a folder's own filter is cleared inside it. */
export const everywhere = "everywhere";
/** The most categories and vocabularies the server takes in one filter, and the most answers offered. */
export const choiceLimit = 20;
export const peopleLimit = 5;
/** The most Yes/No fields the server takes. */
export const yesNoLimit = 10;

/** Two bounds as they are typed. An empty one leaves its end open. */
export interface Bounds {
  from: string;
  to: string;
}
export interface FilterValues {
  /** The current user or the UUIDs of others. */
  owner: string[];
  created: DateRange;
  category: { ids: string[]; all: boolean };
  status: (typeof statuses)[number];
  /** A folder's selector, or `everywhere`. */
  folder: string;
  creator: string[];
  versions: Bounds;
  openView: (typeof openViewStates)[number];
  searchIn: (typeof searchFields)[number][];
  answer: { answers: string[]; any: boolean; whole: boolean };
  answerCount: Bounds;
  vocabulary: string[];
  datatype: DatatypeFamily[];
  source: (typeof sourceSystems)[number][];
  rule: (typeof ruleKinds)[number][];
  /** A template version's selector. */
  template: string;
  /** A field's name and its value, either of which may be empty. */
  field: Bounds;
  /** The path of each Yes/No field, as a JSON Pointer without array positions, and the answer sought. */
  yesNo: { path: string; answer: YesNoAnswer }[];
}
/** The filters set, whose keys stand in the order they were set. */
export type MoreFilters = { [K in MoreFilterId]?: FilterValues[K] };

/** A request being built: its parameters, and the conditions its `q` joins. */
export interface ListingRequest {
  query: URLSearchParams;
  conditions: string[];
  /** The identity a selector names. */
  iri(selector: string): string;
}
interface Codec<V> {
  /** The address parameters. The first carries the filter, and its place among the filters. */
  params: readonly [string, ...string[]];
  /** The value the parameters hold, in their order. The first is present. */
  read(first: string, ...rest: (string | null)[]): V | undefined;
  write(value: V): (string | null)[];
  send(value: V, request: ListingRequest): void;
  /** The value without what says nothing, or nothing when that is all there was. */
  settle(value: V): V | undefined;
  /** What the server would refuse in a settled value, as a translation key, or nothing. */
  problem?(value: V): string;
}

/** Texts as one parameter value, whatever they hold. */
export const joinTexts = (texts: readonly string[]) =>
  texts.map((text) => text.replace(/[\\|]/g, "\\$&")).join("|");
export function splitTexts(value: string): string[] {
  const texts: string[] = [];
  let text = "";
  for (let i = 0; i < value.length; i++) {
    const character = value.charAt(i);
    if (character === "|") {
      texts.push(text);
      text = "";
    } else text += character === "\\" && i + 1 < value.length ? value.charAt(++i) : character;
  }
  return [...texts, text];
}

/** A text as one quoted phrase of the query syntax. */
const phrase = (text: string) => `"${text.replace(/[\\"]/g, "\\$&")}"`;
/**
 * An answer as the answer syntax takes it. That syntax reads a backslash before the closing quotation
 * mark as part of the phrase, so a text that ends in one is written with its marks escaped instead.
 */
const answerText = (text: string) =>
  text.endsWith("\\") ? text.replace(/[^\p{L}\p{N}]/gu, "\\$&") : phrase(text);
/** A field's name as the query syntax takes it, where a colon would end the name. */
const fieldName = (name: string) => phrase(name).replace(/:/g, "\\:");

const unique = <T>(values: readonly T[]) => [...new Set(values)];
const some = <T>(values: readonly T[]) => (values.length ? unique(values) : undefined);
const upTo = (limit: number) => (values: readonly unknown[]) =>
  values.length > limit ? "MoreFilters.Problem.TooLong" : "";

/** A filter that holds several of a fixed list of choices, which it keeps in the list's order. */
const choices = <T extends string>(
  param: string,
  all: readonly T[],
  send: (chosen: T[]) => readonly string[] = (chosen) => chosen,
): Codec<T[]> => {
  const inOrder = (chosen: readonly string[]) => all.filter((choice) => chosen.includes(choice));
  return {
    params: [param],
    read: (value) => inOrder(value.split(",")),
    write: (chosen) => [chosen.join(",")],
    send: (chosen, { query }) => query.set(param, send(chosen).join(",")),
    settle: (chosen) => some(inOrder(chosen)),
  };
};
/** A filter that holds one of a fixed list of choices. */
const choice = <T extends string>(param: string, all: readonly T[], send: (chosen: T) => string): Codec<T> => ({
  params: [param],
  read: (value) => all.find((known) => known === value),
  write: (chosen) => [chosen],
  send: (chosen, { query }) => query.set(param, send(chosen)),
  settle: (chosen) => chosen,
});
const person = /^(?:me|[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/i;
const people = (param: string): Codec<string[]> => ({
  params: [param],
  read: (value) => value.split(",").filter((id) => person.test(id)),
  write: (ids) => [ids.join(",")],
  send: (ids, { query }) => query.set(param, ids.join(",")),
  settle: some,
  problem: upTo(peopleLimit),
});
const trimmed = ({ from, to }: Bounds): Bounds | undefined => {
  const bounds = { from: from.trim(), to: to.trim() };
  return bounds.from || bounds.to ? bounds : undefined;
};
/** Two bounds, neither of which can hold a hyphen, as one parameter value. */
const bounds = (param: string): Pick<Codec<Bounds>, "params" | "read" | "write" | "settle"> => ({
  params: [param],
  read(value) {
    const [from, to, more] = value.split("-");
    return from === undefined || to === undefined || more !== undefined ? undefined : { from, to };
  },
  write: ({ from, to }) => [`${from}-${to}`],
  settle: trimmed,
});
/** The largest number the server reads in a version or a count. */
const largest = 2147483647;
const version = /^(?:0|[1-9]\d{0,9})(?:\.(?:0|[1-9]\d{0,9})){0,2}$/;
const isVersion = (text: string) => version.test(text) && text.split(".").every((part) => Number(part) <= largest);
/** The first or last full version a bound covers, since 2 stands for every version from 2.0.0 on. */
const fullVersion = (text: string, missing: number) => {
  const parts = text.split(".").map(Number);
  return [parts[0] ?? missing, parts[1] ?? missing, parts[2] ?? missing];
};
function versionOrder(from: string, to: string) {
  const low = fullVersion(from, 0);
  const high = fullVersion(to, largest);
  const at = low.findIndex((part, index) => part !== high[index]);
  return at < 0 || low[at]! < high[at]!;
}
const isCount = (text: string) => /^[1-9]\d{0,9}$/.test(text) && Number(text) <= largest;
/** What is wrong with two bounds, when `valid` judges each one written and `ordered` the two together. */
const boundsProblem =
  (valid: (text: string) => boolean, invalid: string, ordered: (from: string, to: string) => boolean, order: string) =>
  ({ from, to }: Bounds) => {
    if ((from && !valid(from)) || (to && !valid(to))) return invalid;
    return from && to && !ordered(from, to) ? order : "";
  };
const vocabulary = /^[A-Za-z0-9][A-Za-z0-9_.:/-]{0,99}$/;
const pointer = /^(?:\/(?=[^/]*\S)(?:[^~/\p{Cc}]|~[01])+)+$/u;

const codecs: { [K in MoreFilterId]: Codec<FilterValues[K]> } = {
  owner: people("owned_by"),
  created: {
    params: ["created", "created_after", "created_before"],
    read: (preset, after, before) => readRange(preset, after ?? null, before ?? null),
    write: ({ preset, after, before }) =>
      preset === "custom" ? [preset, after ?? null, before ?? null] : [preset, null, null],
    send: (range, { query }) => sendRange(query, "created", range),
    settle: (range) => (range.preset !== "custom" || range.after || range.before ? range : undefined),
    problem: rangeProblem,
  },
  category: {
    params: ["category_id", "category_match"],
    read: (ids, match) => ({ ids: ids.split(",").filter((id) => /^https?:\/\/[^\s,]+$/.test(id)), all: match === "all" }),
    write: ({ ids, all }) => [ids.join(","), all ? "all" : null],
    send({ ids, all }, { query }) {
      query.set("category_id", ids.join(","));
      if (ids.length > 1) query.set("category_match", all ? "all" : "any");
    },
    settle: ({ ids, all }) => (ids.length ? { ids: unique(ids), all: all && ids.length > 1 } : undefined),
    problem: ({ ids }) => upTo(choiceLimit)(ids),
  },
  status: choice("publication_status", statuses, (status) => "bibo:" + status),
  folder: {
    params: ["within"],
    read: (folder) => folder,
    write: (folder) => [folder],
    send: (folder, { query, iri }) => query.set("folder_id", iri(folder)),
    settle: (folder) => folder || undefined,
  },
  creator: people("created_by"),
  versions: {
    ...bounds("version_range"),
    send({ from, to }, { query }) {
      if (from) query.set("min_version", from);
      if (to) query.set("max_version", to);
    },
    problem: boundsProblem(isVersion, "MoreFilters.Problem.Version", versionOrder, "MoreFilters.Problem.VersionOrder"),
  },
  openView: choice("is_open", openViewStates, (state) => state),
  searchIn: choices("q_fields", searchFields),
  answer: {
    params: ["answer", "answer_match", "answer_whole"],
    read: (answers, match, whole) => ({ answers: splitTexts(answers), any: match === "any", whole: whole === "true" }),
    write: ({ answers, any, whole }) => [joinTexts(answers), any ? "any" : null, whole ? "true" : null],
    send({ answers, any, whole }, { conditions }) {
      const terms = answers.map((answer) => `[pv]${whole ? "=" : ""}${answerText(answer)}`);
      if (any && terms.length > 1) conditions.push(`(${terms.join(" OR ")})`);
      else conditions.push(...terms);
    },
    settle({ answers, any, whole }) {
      const texts = some(answers.map((answer) => answer.trim()).filter(Boolean));
      return texts && { answers: texts, any: any && texts.length > 1, whole };
    },
    problem: ({ answers }) => upTo(choiceLimit)(answers),
  },
  answerCount: {
    ...bounds("answer_count"),
    send({ from, to }, { query }) {
      if (from && from === to) query.set("value_count", from);
      else {
        if (from) query.set("min_values", from);
        if (to) query.set("max_values", to);
      }
    },
    problem: boundsProblem(
      isCount,
      "MoreFilters.Problem.Count",
      (from, to) => Number(from) <= Number(to),
      "MoreFilters.Problem.CountOrder",
    ),
  },
  vocabulary: {
    params: ["term_source"],
    read: (value) => value.split(",").filter((name) => vocabulary.test(name)),
    write: (names) => [names.join(",")],
    send: (names, { query }) => query.set("term_source", names.join(",")),
    settle: some,
    problem: upTo(choiceLimit),
  },
  datatype: choices("datatype", datatypeFamilyNames, (families) =>
    families.flatMap((family) => datatypeFamilies[family]),
  ),
  source: choices("source_system", sourceSystems),
  rule: choices("rule_kind", ruleKinds),
  template: {
    params: ["is_based_on"],
    read: (template) => template,
    write: (template) => [template],
    send: (template, { query, iri }) => query.set("is_based_on", iri(template)),
    settle: (template) => template || undefined,
  },
  field: {
    params: ["field"],
    read(value) {
      const [from = "", to = ""] = splitTexts(value);
      return { from, to };
    },
    write: ({ from, to }) => [joinTexts([from, to])],
    send: ({ from, to }, { conditions }) =>
      conditions.push(`${from ? fieldName(from) : "*"}:${to ? phrase(to) : "*"}`),
    settle: trimmed,
  },
  yesNo: {
    params: ["boolean_answers"],
    read(value) {
      const texts = splitTexts(value);
      return texts.flatMap((path, index) => {
        const answer = yesNoAnswers.find((known) => known === texts[index + 1]);
        return index % 2 === 0 && answer && pointer.test(path) ? [{ path, answer }] : [];
      });
    },
    write: (fields) => [joinTexts(fields.flatMap(({ path, answer }) => [path, answer]))],
    send(fields, { query }) {
      for (const { path, answer } of fields) {
        query.append("boolean_path", path);
        query.append("boolean_answer", answer);
      }
    },
    settle: (fields) => (fields.length ? fields : undefined),
    problem: upTo(yesNoLimit),
  },
};

/** The address parameters that carry these filters. */
export const moreFilterParams: readonly string[] = moreFilters.flatMap(({ id }) => codecs[id].params);
/** The parameters of the filters that find instances alone. */
export const instanceFilterParams: readonly string[] = moreFilters.flatMap(({ id, group }) =>
  group === "instance" ? codecs[id].params : [],
);

export const filterDefinition = (id: MoreFilterId) => moreFilters.find((filter) => filter.id === id)!;
/** The filters set, in the order they were set. */
export const setFilters = (filters: MoreFilters) =>
  (Object.keys(filters) as MoreFilterId[]).filter((id) => filters[id] !== undefined);

/** The filters with one of them set or cleared. One already set keeps its place. */
export function withFilter<K extends MoreFilterId>(
  filters: MoreFilters,
  id: K,
  value: FilterValues[K] | undefined,
): MoreFilters {
  const next = { ...filters, [id]: value };
  // Yes/No answers are those of the chosen template, so they go with it.
  if (id === "template" && value !== filters.template) delete next.yesNo;
  return Object.fromEntries(Object.entries(next).filter(([, held]) => held !== undefined));
}
/** The value as it is kept, or nothing when it says nothing. */
export const settled = <K extends MoreFilterId>(id: K, value: FilterValues[K] | undefined) =>
  value === undefined ? undefined : codecs[id].settle(value);
/** What keeps a value from being applied, as a translation key, or nothing. */
export function filterProblem<K extends MoreFilterId>(id: K, value: FilterValues[K] | undefined): string {
  const kept = settled(id, value);
  return kept === undefined ? "" : (codecs[id].problem?.(kept) ?? "");
}
/** Which of two bounds with a problem to mark: each that is wrong by itself, or both where only their order is. */
export function wrongBounds(id: "versions" | "answerCount", bounds: Bounds): readonly (keyof Bounds)[] {
  const ends = ["from", "to"] as const;
  const wrong = ends.filter((end) => filterProblem(id, { from: "", to: "", [end]: bounds[end] }));
  return wrong.length ? wrong : ends;
}

/** What the server refuses together with a template, since only instances are made from one. */
const withoutTemplate: ReadonlySet<MoreFilterId> = new Set([
  "status", "versions", "answerCount", "vocabulary", "datatype", "source", "rule",
]);
/** What the list of community folders takes. Its server reads the folders from the graph, by these alone. */
const inCommunity: ReadonlySet<MoreFilterId> = new Set(["category", "status", "answer", "field"]);

/** Why a filter cannot be set: another filter it does not go with, or the page it is set on. */
export type Unavailable = { filter: MoreFilterId | "type" } | { place: "community" };
/**
 * Why a filter cannot be added to the ones set, or nothing when it can. `types` are the kinds of
 * artifact the Type filter names, and `community` is whether the page lists the community folders.
 */
export function unavailable(
  id: MoreFilterId,
  set: MoreFilters,
  types: readonly ResourceType[],
  community = false,
): Unavailable | undefined {
  if (community && !inCommunity.has(id)) return { place: "community" };
  if (withoutTemplate.has(id)) return set.template === undefined ? undefined : { filter: "template" };
  if (id === "template" || (id === "yesNo" && set.template === undefined)) {
    const other = setFilters(set).find((other) => withoutTemplate.has(other));
    if (other) return { filter: other };
    if (types.some((type) => type !== "instance")) return { filter: "type" };
  }
  return undefined;
}

/**
 * The filters an address names. A value the server would refuse is left out, and so is a filter that
 * does not go with one set before it, so that an address written by hand asks for nothing it refuses.
 */
export function readMoreFilters(params: URLSearchParams, types: readonly ResourceType[]): MoreFilters {
  const ids = new Map(moreFilters.map(({ id }) => [codecs[id].params[0], id]));
  let filters: MoreFilters = {};
  const read = <K extends MoreFilterId>(id: K) => {
    const [first, ...rest] = codecs[id].params;
    const value = settled(id, codecs[id].read(params.get(first) ?? "", ...rest.map((param) => params.get(param))));
    if (value !== undefined && !filterProblem(id, value) && !unavailable(id, filters, types))
      filters = withFilter(filters, id, value);
  };
  for (const param of params.keys()) {
    const id = ids.get(param);
    if (id && id !== "yesNo") read(id);
  }
  // Setting the template clears the answers, so they are read after it, and put back in their place.
  if (filters.template !== undefined && params.has(codecs.yesNo.params[0])) {
    read("yesNo");
    filters = Object.fromEntries(
      [...params.keys()].flatMap((param) => {
        const id = ids.get(param);
        return id && filters[id] !== undefined ? [[id, filters[id]]] : [];
      }),
    );
  }
  return filters;
}
/** The address parameters of the filters set, in the order they were set. */
export function moreFilterQuery(filters: MoreFilters): Record<string, string> {
  const query: Record<string, string> = {};
  const write = <K extends MoreFilterId>(id: K) => {
    const value = filters[id];
    if (value === undefined) return;
    const written = codecs[id].write(value);
    codecs[id].params.forEach((param, index) => {
      const text = written[index];
      if (text != null) query[param] = text;
    });
  };
  for (const id of setFilters(filters)) write(id);
  return query;
}
/** A query with some of its parameters last, in an order of their own, which for filters is the order of their chips. */
export const withLast = <T>(query: Record<string, T>, last: Record<string, T>): Record<string, T> => ({
  ...Object.fromEntries(Object.entries(query).filter(([param]) => !(param in last))),
  ...last,
});
/** Add the filters to a request. */
export function sendMoreFilters(filters: MoreFilters, request: ListingRequest) {
  const send = <K extends MoreFilterId>(id: K) => {
    const value = filters[id];
    if (value !== undefined) codecs[id].send(value, request);
  };
  for (const id of setFilters(filters)) send(id);
}

/** Where a listing is: inside a folder, whose selector is given, among the community folders, or neither. */
export interface ListingPlace {
  folder?: string;
  community?: boolean;
}
/**
 * The filters a listing shows and sends. Inside a folder the folder itself is one of them as soon as
 * another is set, until it is cleared. Among the community folders the ones that list does not take
 * are left out, and the address keeps them for the next place.
 */
export function filtersInPlace(filters: MoreFilters, place: ListingPlace): MoreFilters {
  const { folder, ...others } = filters;
  const set = setFilters(filters);
  if (place.community)
    return Object.fromEntries(set.filter((id) => inCommunity.has(id)).map((id) => [id, filters[id]]));
  if (folder === everywhere) return others;
  if (folder === undefined && place.folder !== undefined && set.length) return { folder: place.folder, ...others };
  return filters;
}
/**
 * The filters to keep once one of those a listing shows is set or cleared. The last one cleared takes
 * the folder the listing added with it.
 */
export function changeInPlace<K extends MoreFilterId>(
  filters: MoreFilters,
  place: ListingPlace,
  id: K,
  value: FilterValues[K] | undefined,
): MoreFilters {
  const shown = filtersInPlace(filters, place);
  const added = filters.folder === undefined && shown.folder !== undefined;
  // The folder the listing added, applied again as it stands, is still the one it added.
  if (id === "folder" && added && value === place.folder) return filters;
  // A folder changes among the filters on show, so its chip keeps its place, and one set again comes last.
  let next = withFilter(id === "folder" ? shown : filters, id, value);
  // The address may hold filters this page leaves out, and one that does not go with the new one goes.
  if (place.community && value !== undefined)
    for (const other of setFilters(next))
      if (!inCommunity.has(other) && unavailable(other, { [id]: value }, [])) next = withFilter(next, other, undefined);
  if (id === "folder" && value === undefined && place.folder !== undefined) next = withFilter(next, "folder", everywhere);
  const others = setFilters(next).filter((other) => other !== "folder");
  return next.folder === everywhere && !others.length ? withFilter(next, "folder", undefined) : next;
}
