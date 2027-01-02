import { TestBed } from "@angular/core/testing";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { host } from "../testing/host";
import { instance, instances } from "../testing/instance";
import { Backend } from "./backend.service";
import type { CategoryNode } from "./category";
import { FilterDirectory } from "./filter-directory";
import { searchDelay } from "./group-picker";
import { MoreFilterBody } from "./more-filter-body";
import { type MoreFilterId, type MoreFilters, filterProblem } from "./more-filters";

const user = (n: string) => "https://repo.example.org/users/" + n;
const ann = "f41d7e08-6297-493d-9a60-787268075e33";
const category = (id: string, name: string, children: CategoryNode[] = []) =>
  ({ "@id": id, "schema:name": name, currentUserPermissions: { capabilities: [], owner: false }, children }) as unknown as CategoryNode;
const tree = category("root", "CEDAR", [
  category("bio", "Biology", [category("assay", "Assays", [category("blood", "Blood")])]),
  category("archive", "Archive"),
]);
const folder = (id: string, name = id) => ({ "@id": id, resourceType: "folder", "schema:name": name });
const inside: Record<string, string[]> = { home: ["alpha", "beta"], alpha: ["inner"], outside: ["far"] };
const core = "https://schema.metadatacenter.org/core/";
const yesNo = (name: string) => ({
  "@type": core + "TemplateField", "schema:name": name, _ui: { inputType: "boolean" },
  properties: { "@value": { type: ["boolean", "null"] } },
});
const specimen = {
  "@id": "t", "schema:name": "Specimen Record", "pav:version": "1.0.0",
  _ui: { order: ["Frozen", "Consent"] }, properties: { Frozen: yesNo("Frozen"), Consent: yesNo("Consent") },
};

/** A server that answers from the fixtures above, unless `answers` holds another answer or a refusal. */
function serve(answers: Record<string, unknown> = {}) {
  return vi.fn(async (path: string, _method?: string, _body?: unknown, _etag?: string, _signal?: AbortSignal) => {
    const url = new URL(path, "https://x");
    const id = decodeURIComponent(url.pathname.split("/")[2] ?? "");
    const given = Object.entries(answers).find(([start]) => path.startsWith(start))?.[1];
    if (given instanceof Error) throw given;
    const data = given
      ?? (path === "/categories/tree" ? tree
        : url.pathname.endsWith("/contents")
          ? { resources: (inside[id] ?? []).map((name) => folder(name)), totalCount: inside[id]?.length ?? 0 }
          : path.startsWith("/folders/") ? { ...folder(id), pathInfo: [folder("outside"), folder(id)] }
            : path.startsWith("/templates/") ? specimen
              : path.startsWith("/users?") ? { users: [{ "@id": user(ann), firstName: "Ann" }], totalCount: 1, paging: {} }
                : path.startsWith("/search/term-sources")
                  ? { termSources: url.searchParams.get("q") ? ["LOINC"] : ["NCIT", "HP"], totalCount: 2 }
                  : { resources: [{ "@id": "t1", "schema:name": "Clinical Study", "pav:version": "1.0.0" }], totalCount: 1 });
    return { data, etag: null };
  });
}
async function render(filter: MoreFilterId, initial: MoreFilters = {}, answers?: Record<string, unknown>) {
  const request = serve(answers);
  TestBed.configureTestingModule({
    providers: [{
      provide: Backend,
      useValue: {
        request, profile: { "@id": user("me"), firstName: "Bob", homeFolderId: "home" },
        config: { userRestAPI: "https://user.example", resourceRestAPI: "https://resource.example" },
      },
    }],
  });
  // The chip of a filter that is set has asked for the names it shows.
  TestBed.inject(FilterDirectory).learn("person", ann, "Ann");
  const fixture = TestBed.createComponent(MoreFilterBody);
  fixture.componentRef.setInput("filter", filter);
  fixture.componentRef.setInput("set", initial);
  const state = { draft: initial, applied: 0, drawn: 0 };
  const show = (draft: MoreFilters) => {
    state.draft = draft;
    fixture.componentRef.setInput("draft", draft);
  };
  show(initial);
  fixture.componentInstance.changed.subscribe(show);
  fixture.componentInstance.apply.subscribe(() => state.applied++);
  fixture.componentInstance.drawn.subscribe(() => state.drawn++);
  const settle = async () => {
    await vi.advanceTimersByTimeAsync(searchDelay + 50);
    fixture.detectChanges();
    await vi.advanceTimersByTimeAsync(0);
    fixture.detectChanges();
  };
  fixture.detectChanges();
  await settle();
  const element = host(fixture);
  const texts = (selector: string) => [...element.querySelectorAll(selector)].map((e) => e.textContent!.replace(/\s+/g, " ").trim());
  const rows = () => [...element.querySelectorAll<HTMLElement>("label.row, [role=treeitem]")];
  const row = (name: string) => rows().find((r) => r.querySelector(".name")?.textContent?.trim() === name)!;
  const boxes = () => instances(element.querySelectorAll('input[type="text"]'), HTMLInputElement, "text box");
  return {
    fixture, element, state, request, settle, texts, rows, row, boxes,
    names: () => texts("label.row .name, [role=treeitem] .name"),
    tree: () => texts("[role=treeitem] .name"),
    chosen: () => rows().filter((r) => r.querySelector("input")?.checked).map((r) => r.querySelector(".name")!.textContent!.trim()),
    pick: async (name: string) => {
      const target = row(name);
      (target.matches("label") ? target.querySelector("input")! : target).click();
      await settle();
    },
    type: async (text: string, box = 0) => {
      const input = boxes()[box]!;
      input.value = text;
      input.dispatchEvent(new Event("input"));
      await settle();
    },
    key: async (name: string, target: Element) => {
      const event = new KeyboardEvent("keydown", { key: name, bubbles: true, cancelable: true });
      target.dispatchEvent(event);
      await settle();
      return event.defaultPrevented;
    },
  };
}
beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => vi.useRealTimers());

describe("The filters with a fixed list of choices", () => {
  it.each<[MoreFilterId, string[], string, unknown]>([
    ["status", ["Draft", "Published"], "Published", "published"],
    ["openView", ["Enabled", "Not enabled"], "Not enabled", "false"],
    ["searchIn", ["Name", "Description", "Identifier"], "Identifier", ["identifier"]],
    ["datatype", ["Controlled term", "Text", "Numeric", "Temporal", "Duration", "Boolean"], "Numeric", ["numeric"]],
    ["source", ["BioPortal", "FHIR", "CompTox"], "FHIR", ["fhir"]],
    ["rule", ["Listed terms", "Branch", "Ontology", "Referenced value constraint", "Intersection"], "Branch", ["branch"]],
  ])("%s", async (filter, names, choice, value) => {
    const body = await render(filter);
    expect(body.names()).toEqual(names);
    await body.pick(choice);
    expect(body.state.draft).toEqual({ [filter]: value });
    expect(body.chosen()).toEqual([choice]);
  });
  it("keep several choices in the list's order, and take one out again", async () => {
    const body = await render("datatype");
    await body.pick("Temporal");
    await body.pick("Numeric");
    expect(body.state.draft).toEqual({ datatype: ["numeric", "temporal"] });
    await body.pick("Temporal");
    expect(body.state.draft).toEqual({ datatype: ["numeric"] });
  });
  it("say which artifacts Status leaves out", async () => {
    expect((await render("status")).texts("p.hint")).toEqual([
      "Folders and instances have no status, so they are left out.",
    ]);
  });
  it("say so for Version range too", async () => {
    expect((await render("versions")).texts("p.hint")[0]).toContain("so they are left out.");
  });
});

describe("The people of Owner and Created by", () => {
  it.each(["owner", "creator"] as const)("label the %s search by user name", async (kind) => {
    const body = await render(kind);
    const box = body.boxes()[0]!;
    expect(box.placeholder).toBe("Add a user by name");
    expect(body.texts(`#${box.getAttribute("aria-labelledby")}`)).toEqual(["Add a user by name"]);
  });
  it.each(["owner", "creator"] as const)("explains excluded matches in %s", async (kind) => {
    const body = await render(kind, { [kind]: [ann] });
    body.boxes()[0]!.focus();
    await body.type("ann");
    expect(body.texts("p.options")).toEqual(["Already selected"]);
    await body.pick("Ann");
    await body.type("ann");
    expect(body.texts("p.options")).toEqual(["Select the user above."]);
    await body.type("Nobody");
    expect(body.texts("p.options")).toEqual(["No matches found."]);
    await body.type("Bob");
    expect(body.texts("p.options")).toEqual(["Choose Me above"]);
  });
  it.each(["owner", "creator"] as const)("hands focus to the fifth %s picked by Enter or click", async (kind) => {
    const others = ["01", "02", "03", "04"].map((suffix) => ann.slice(0, -2) + suffix);
    const replacement = { "@id": user(others[3]!), firstName: "Zoe" };
    const body = await render(kind, { [kind]: ["me", ...others.slice(0, 3)] }, {
      "/users?": { users: [{ "@id": user(ann), firstName: "Ann" }, replacement], totalCount: 2, paging: {} },
    });
    const box = body.boxes()[0]!;
    box.focus();
    await body.type("ann");
    expect(document.activeElement).toBe(box);
    await body.key("Enter", box);
    expect(box.disabled).toBe(true);
    expect(document.activeElement).toBe(body.row("Ann").querySelector("input:checked"));
    await body.pick("Ann");
    box.focus();
    await body.type("zoe");
    instance(body.element.querySelector("[role=option]"), HTMLElement, "replacement").click();
    await body.settle();
    expect(box.disabled).toBe(true);
    expect(document.activeElement).toBe(body.row("Zoe").querySelector("input:checked"));
  });
  it("are the current user and others found by name, each kept once", async () => {
    const body = await render("owner");
    expect(body.names()).toEqual(["Me"]);
    await body.pick("Me");
    body.boxes()[0]!.focus();
    await body.type("ann");
    instance(body.element.querySelector("[role=option]"), HTMLElement, "person found").click();
    await body.settle();
    expect(body.state.draft).toEqual({ owner: ["me", ann] });
    expect(body.names()).toEqual(["Me", "Ann"]);
    expect(body.texts("p.hint")).toEqual(["Find resources owned by users. Enter up to 5 users."]);
  });
  it("keep the row of one taken out, so that a slip is put right", async () => {
    const body = await render("creator", { creator: [ann] });
    await body.settle();
    expect(body.texts("p.hint")).toEqual(["Find resources created by users. Enter up to 5 users."]);
    await body.pick("Ann");
    expect(body.state.draft).toEqual({ creator: [] });
    expect(body.names()).toEqual(["Me", "Ann"]);
    await body.pick("Ann");
    expect(body.state.draft).toEqual({ creator: [ann] });
  });
  it.each(["owner", "creator"] as const)("limit %s to five including Me", async (kind) => {
    const others = Array.from({ length: 4 }, (_, n) => ann.slice(0, -2) + String(n).padStart(2, "0"));
    const body = await render(kind, { [kind]: [ann, ...others] });
    expect(body.row("Me").querySelector("input")?.disabled).toBe(true);
    expect(body.boxes()[0]!.disabled).toBe(true);
    await body.pick("Ann");
    expect(body.boxes()[0]!.disabled).toBe(false);
    await body.pick("Me");
    expect(body.state.draft[kind]).toHaveLength(5);
    expect(body.row("Ann").querySelector("input")?.disabled).toBe(true);
    expect(body.boxes()[0]!.disabled).toBe(true);
    await body.pick("Me");
    expect(body.boxes()[0]!.disabled).toBe(false);
  });
});

describe("The Category filter", () => {
  it("shows the tree closed, opens a category by its toggle, and chooses by the rest of the row", async () => {
    const body = await render("category");
    expect(body.names()).toEqual(["Archive", "Biology"]);
    body.row("Biology").querySelector<HTMLElement>(".toggle cedar-icon")!.click();
    await body.settle();
    expect(body.names()).toEqual(["Archive", "Biology", "Assays"]);
    expect(body.state.draft).toEqual({});
    await body.pick("Assays");
    expect(body.state.draft).toEqual({ category: { ids: ["assay"], all: false } });
    expect(body.texts("[role=radiogroup] .name")).toEqual([]);
  });
  it("offers any or all once two are chosen", async () => {
    const body = await render("category", { category: { ids: ["archive"], all: false } });
    await body.pick("Biology");
    expect(body.texts("[role=radiogroup] .name")).toEqual(["In any of these", "In all of these"]);
    await body.pick("In all of these");
    expect(body.state.draft).toEqual({ category: { ids: ["archive", "bio"], all: true } });
  });
  it("opens the tree down to what is chosen, and keeps one found by name in sight", async () => {
    const body = await render("category", { category: { ids: ["assay"], all: false } });
    expect(body.tree()).toEqual(["Archive", "Biology", "Assays"]);
    await body.type("blood");
    expect(body.tree()).toEqual(["Biology", "Assays", "Blood"]);
    await body.pick("Blood");
    await body.type("");
    expect(body.tree()).toEqual(["Archive", "Biology", "Assays", "Blood"]);
    await body.type("nothing");
    expect(body.tree()).toEqual([]);
    expect(body.texts("p.hint")).toHaveLength(1);
  });
  it("moves through the tree with the arrow keys from one Tab stop", async () => {
    const body = await render("category");
    const stops = () => body.rows().filter((row) => row.tabIndex === 0).map((row) => row.querySelector(".name")!.textContent);
    expect(stops()).toEqual(["Archive"]);
    await body.key("ArrowDown", body.row("Archive"));
    expect(stops()).toEqual(["Biology"]);
    expect(document.activeElement).toBe(body.row("Biology"));
    await body.key("ArrowRight", body.row("Biology"));
    expect(body.row("Biology").getAttribute("aria-expanded")).toBe("true");
    await body.key("ArrowRight", body.row("Biology"));
    expect(document.activeElement).toBe(body.row("Assays"));
    expect(await body.key(" ", body.row("Assays"))).toBe(true);
    expect(body.state.draft).toEqual({ category: { ids: ["assay"], all: false } });
    await body.key("ArrowLeft", body.row("Assays"));
    expect(document.activeElement).toBe(body.row("Biology"));
    await body.key("ArrowLeft", body.row("Biology"));
    expect(body.names()).toEqual(["Archive", "Biology"]);
    await body.key("Home", body.row("Biology"));
    expect(document.activeElement).toBe(body.row("Archive"));
    expect(await body.key("x", body.row("Archive"))).toBe(false);
  });
  it("says why the categories cannot be read", async () => {
    const body = await render("category", {}, { "/categories/tree": new Error("The server is away.") });
    expect(body.texts("[role=alert]")).toEqual(["The server is away."]);
  });
});

describe("The Folder filter", () => {
  it("begins at Home and reads a folder as it opens", async () => {
    const body = await render("folder");
    expect(body.names()).toEqual(["Home", "alpha", "beta"]);
    body.row("alpha").querySelector<HTMLElement>(".toggle cedar-icon")!.click();
    await body.settle();
    expect(body.names()).toEqual(["Home", "alpha", "inner", "beta"]);
    await body.pick("inner");
    expect(body.state.draft).toEqual({ folder: "inner" });
    expect(body.chosen()).toEqual(["inner"]);
  });
  it("shows a folder outside Home beneath the folders a person can open", async () => {
    const body = await render("folder", { folder: "far" });
    expect(body.names()).toEqual(["Home", "alpha", "beta", "outside", "far"]);
    expect(body.chosen()).toEqual(["far"]);
  });
  it("finds folders by name", async () => {
    const body = await render("folder", {}, { "/search?": { resources: [folder("x", "HuBMAP")], totalCount: 1 } });
    await body.type("hub");
    expect(body.names()).toEqual(["HuBMAP"]);
    await body.pick("HuBMAP");
    expect(body.state.draft).toEqual({ folder: "x" });
  });
  it("says why a folder cannot be read", async () => {
    const body = await render("folder", {}, { "/folders/home/contents": new Error("The server is away.") });
    expect(body.texts("[role=alert]")).toEqual(["The server is away."]);
  });
});

describe("The choices found on the server", () => {
  it("are listed before anything is typed, beneath the ones chosen", async () => {
    const body = await render("vocabulary", { vocabulary: ["LOINC"] });
    expect(body.names()).toEqual(["LOINC", "NCIT", "HP"]);
    expect(body.texts("p.hint")).toEqual(["Finds lists that draw answers from any chosen vocabulary."]);
    await body.pick("HP");
    expect(body.state.draft).toEqual({ vocabulary: ["LOINC", "HP"] });
    expect(body.names()).toEqual(["LOINC", "NCIT", "HP"]);
    await body.type("lo");
    expect(body.names()).toEqual(["LOINC"]);
    expect(body.texts("p.hint")[0]).toBe("More match than are shown. Type more to narrow them.");
  });
  it("wait for a pause in the typing, and drop an answer that is late", async () => {
    const body = await render("vocabulary");
    const [box] = body.boxes();
    for (const text of ["l", "lo", "loi"]) {
      box!.value = text;
      box!.dispatchEvent(new Event("input"));
      body.fixture.detectChanges();
    }
    await body.settle();
    expect(body.request.mock.calls.map(([path]) => path)).toEqual([
      "/search/term-sources?limit=50", "/search/term-sources?limit=50&q=loi",
    ]);
    expect(body.request.mock.calls[0]![4]?.aborted).toBe(true);
  });
  it("are one template's version, each with its number", async () => {
    const body = await render("template");
    expect(body.texts("label.row .note")).toEqual(["1.0.0"]);
    await body.pick("Clinical Study");
    expect(body.state.draft).toEqual({ template: "t1" });
  });
  it("say when none match", async () => {
    const none = await render("vocabulary", {}, { "/search/term-sources": { termSources: [], totalCount: 0 } });
    expect(none.texts("p.hint")[0]).toBe("No vocabulary matches.");
  });
  it("say why the server cannot answer", async () => {
    const failed = await render("vocabulary", {}, { "/search/term-sources": new Error("The server is away.") });
    expect(failed.texts("[role=alert]")).toEqual(["The server is away."]);
  });
});

describe("The Answer filter", () => {
  const answer = (answers: string[], part = {}) => ({ answer: { answers, any: false, whole: false, ...part } });
  it("keeps an answer on Enter, makes room for the next, and applies on Enter in the empty box", async () => {
    const body = await render("answer");
    const box = () => body.boxes()[0]!;
    expect(body.texts("label")[0]).toBe("Lists this answer");
    await body.type("Female");
    await body.key("Enter", box());
    expect(body.state.draft).toEqual(answer(["Female", ""]));
    expect(box().value).toBe("");
    expect(box().placeholder).toBe("Add another");
    await body.type("Male");
    expect(body.texts("label")[0]).toBe("Lists these answers");
    expect(body.state.draft).toEqual(answer(["Female", "Male"]));
    await body.key("Enter", box());
    expect(body.state.applied).toBe(0);
    await body.key("Enter", box());
    expect(body.state.applied).toBe(1);
  });
  it("offers all or any of two, and the whole answer only", async () => {
    const body = await render("answer", answer(["Female", "Male", ""]));
    expect(body.names()).toEqual(["All of them", "Any of them", "Whole answer only"]);
    expect(body.chosen()).toEqual(["All of them"]);
    await body.pick("Any of them");
    await body.pick("Whole answer only");
    expect(body.state.draft).toEqual(answer(["Female", "Male", ""], { any: true, whole: true }));
  });
  it("takes an answer back by its button or by Backspace, and keeps focus in the box", async () => {
    const body = await render("answer", answer(["Female", "Male", ""]));
    const remove = body.element.querySelector<HTMLButtonElement>(".token button")!;
    expect(remove.getAttribute("aria-label")).toBe("Remove Female");
    remove.click();
    await body.settle();
    expect(body.state.draft).toEqual(answer(["Male", ""]));
    expect(document.activeElement).toBe(body.boxes()[0]);
    await body.key("Backspace", body.boxes()[0]!);
    expect(body.state.draft).toEqual(answer([""]));
  });
  it("does not take the Enter that ends a composition", async () => {
    const body = await render("answer", answer(["日本"]));
    body.boxes()[0]!.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", isComposing: true, bubbles: true }));
    expect(body.state.draft).toEqual(answer(["日本"]));
  });
});

describe("The filters with two boxes", () => {
  it.each<[MoreFilterId, string[]]>([
    ["versions", ["From", "To"]],
    ["answerCount", ["At least", "At most"]],
    ["field", ["Field name", "Value"]],
  ])("%s", async (filter, labels) => {
    const body = await render(filter);
    expect(body.texts(".pair label")).toEqual(labels);
    await body.type("2");
    await body.type("3", 1);
    expect(body.state.draft).toEqual({ [filter]: { from: "2", to: "3" } });
    await body.key("Enter", body.boxes()[1]!);
    expect(body.state.applied).toBe(1);
  });
  it("say what is wrong once a box is left, not while it is typed in, and do not apply it", async () => {
    const body = await render("versions");
    await body.type("2.");
    expect(filterProblem("versions", body.state.draft.versions)).not.toBe("");
    expect(body.texts("[role=alert]")).toEqual([]);
    await body.key("Enter", body.boxes()[0]!);
    expect(body.texts("[role=alert]")).toEqual(["Write a version as 2, 2.1 or 2.1.0."]);
    expect(body.state.applied).toBe(0);
    await body.type("2.1");
    expect(body.texts("[role=alert]")).toEqual([]);
  });
  it.each<[MoreFilterId, string, string, boolean[]]>([
    ["versions", "2.x", "", [true, false]],
    ["versions", "2", "3.x", [false, true]],
    ["versions", "2.x", "3.x", [true, true]],
    ["versions", "3", "2", [true, true]],
    ["versions", "2", "3", [false, false]],
    ["answerCount", "0", "5", [true, false]],
    ["answerCount", "5", "1", [true, true]],
  ])("%s from “%s” to “%s” mark the boxes that are wrong", async (filter, from, to, wrong) => {
    const body = await render(filter);
    await body.type(from);
    await body.type(to, 1);
    await body.key("Enter", body.boxes()[1]!);
    const error = body.element.querySelector("[role=alert]")?.id ?? null;
    expect(body.boxes().map((box) => box.getAttribute("aria-invalid") === "true")).toEqual(wrong);
    expect(body.boxes().map((box) => box.getAttribute("aria-describedby"))).toEqual(wrong.map((is) => (is ? error : null)));
  });
});

describe("The Yes/No answer filter", () => {
  const selects = (body: Awaited<ReturnType<typeof render>>) =>
    instances(body.element.querySelectorAll("select"), HTMLSelectElement, "answer");
  const choose = async (body: Awaited<ReturnType<typeof render>>, index: number, value: string) => {
    const select = selects(body)[index]!;
    select.value = value;
    select.dispatchEvent(new Event("change"));
    await body.settle();
  };
  it("lists the template's fields, each with its five choices, in the template's order", async () => {
    const body = await render("yesNo", { template: "t" });
    expect(body.texts(".heading")).toEqual(["Yes/No fields of Specimen Record"]);
    expect(body.texts("label.choice .name")).toEqual(["Frozen", "Consent"]);
    expect([...selects(body)[0]!.options].map((option) => option.text.trim())).toEqual([
      "Any", "Yes", "No", "Answered", "Not answered",
    ]);
    expect(body.state.drawn).toBeGreaterThan(1);
    await choose(body, 1, "answered");
    await choose(body, 0, "true");
    expect(body.state.draft.yesNo).toEqual([
      { path: "/Frozen", answer: "true" }, { path: "/Consent", answer: "answered" },
    ]);
    await choose(body, 0, "");
    expect(body.state.draft.yesNo).toEqual([{ path: "/Consent", answer: "answered" }]);
  });
  it("keeps a row for a field the address names and the template does not hold", async () => {
    const body = await render("yesNo", { template: "t", yesNo: [{ path: "/Gone", answer: "false" }] });
    expect(body.texts("label.choice .name")).toEqual(["Frozen", "Consent", "Gone"]);
    await choose(body, 2, "");
    expect(body.state.draft.yesNo).toEqual([]);
    expect(body.texts("label.choice .name")).toHaveLength(3);
  });
  it("says when a template has no such field", async () => {
    const none = await render("yesNo", { template: "t" }, { "/templates/": { "@id": "t", "schema:name": "Plain" } });
    expect(none.texts("p.hint")).toEqual(["This template has no Yes/No fields."]);
  });
  it("says why a template cannot be read", async () => {
    const failed = await render("yesNo", { template: "t" }, { "/templates/": new Error("The server is away.") });
    expect(failed.texts("[role=alert]")).toEqual(["The server is away."]);
  });
});
