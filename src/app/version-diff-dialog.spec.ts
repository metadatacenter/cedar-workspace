import { TestBed, type ComponentFixture } from "@angular/core/testing";
import { provideRouter } from "@angular/router";
import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from "vitest";
import { Backend, HttpError } from "./backend.service";
import { provideWorkspaceTranslations } from "./i18n";
import { Resource } from "./resource";
import { useDeploymentDomain } from "./resource-address";
import {
  ValueConstraintDiff,
  VersionDiffDialog,
  comparableVersions,
  comparisonOrder,
  defaultComparison,
  diffPath,
  validDiff,
} from "./version-diff-dialog";
import { Workspace } from "./workspace";
import { testConfig } from "../testing/config";
import { defined } from "../testing/defined";
import { host } from "../testing/host";
import { instance, instances } from "../testing/instance";

const base = "https://repo.metadatacenter.org/value-constraints/";
const uuid = (n: number) => `10000000-0000-4000-8000-00000000000${n}`;
const version = (n: number, number: string, extra: Partial<Resource> = {}): Resource => ({
  "@id": base + uuid(n),
  resourceType: "value-constraint",
  "schema:name": "Cell types",
  "pav:version": number,
  "bibo:status": "bibo:published",
  currentUserPermissions: { capabilities: ["readResource"] },
  ...extra,
});
const v3 = version(3, "3.0.0", { "bibo:status": "bibo:draft" });
const v2 = version(2, "2.0.0");
const v1 = version(1, "1.0.0");
const hidden = version(4, "0.5.0", { activeUserCanRead: false });
/** The report of version 2.0.0, whose history lists every version newest first. */
const current: Resource = { ...v2, versions: [v3, v2, v1, hidden] };

const member = (code: string, display: string | null) => ({
  iri: "http://purl.obolibrary.org/obo/CL_" + code,
  code,
  display,
  system: "http://purl.obolibrary.org/obo/cl.owl",
  version: "2026-01-01",
  inactive: false,
});
const reply = (changes: Partial<ValueConstraintDiff> = {}): ValueConstraintDiff => ({
  status: "complete",
  beforeTotal: 120,
  afterTotal: 121,
  sharedCount: 118,
  totalCapped: false,
  truncated: false,
  addedCount: 3,
  removedCount: 2,
  newlyObsoleteCount: 1,
  labelsChangedCount: 1,
  pathsChangedCount: 4,
  metadataChangedCount: 0,
  added: [member("0000001", "Epithelial cell"), member("0000002", null), member("0000003", "Basal cell")],
  removed: [member("0000010", "Goblet cell"), member("0000011", "Club cell")],
  newlyObsolete: [{ ...member("0000020", "Obsolete cell"), inactive: true }],
  labelsChanged: [
    {
      iri: "http://purl.obolibrary.org/obo/CL_0000030",
      code: "0000030",
      system: "http://purl.obolibrary.org/obo/cl.owl",
      beforeDisplay: "Ciliated cell",
      afterDisplay: "Multiciliated cell",
    },
  ],
  pathsChanged: ["http://purl.obolibrary.org/obo/CL_HIERARCHY_ROUTE"],
  metadataChanged: [],
  diagnostics: [],
  ...changes,
});

type Request = (
  path: string,
  method?: string,
  body?: unknown,
  etag?: string | null,
  signal?: AbortSignal,
) => Promise<{ data: unknown }>;

const originalShowModal = Object.getOwnPropertyDescriptor(HTMLDialogElement.prototype, "showModal");
beforeEach(() =>
  Object.defineProperty(HTMLDialogElement.prototype, "showModal", {
    configurable: true,
    value: vi.fn(function (this: HTMLDialogElement) {
      this.open = true;
    }),
  }),
);
afterEach(() => {
  vi.restoreAllMocks();
  useDeploymentDomain(null);
  if (originalShowModal)
    Object.defineProperty(HTMLDialogElement.prototype, "showModal", originalShowModal);
  else Reflect.deleteProperty(HTMLDialogElement.prototype, "showModal");
});

const text = (element: Element | null | undefined) =>
  (element?.textContent ?? "").replace(/\s+/g, " ").trim();

async function open(resource: Resource, answer: Request, wait = true) {
  const request: Mock<Request> = vi.fn<Request>(answer);
  TestBed.configureTestingModule({
    imports: [VersionDiffDialog],
    providers: [{ provide: Backend, useValue: { request } }],
  });
  const fixture = TestBed.createComponent(VersionDiffDialog);
  fixture.componentRef.setInput("resource", resource);
  fixture.detectChanges();
  if (wait) await settled(fixture);
  return { fixture, request, el: host(fixture) };
}
async function settled(fixture: ComponentFixture<VersionDiffDialog>) {
  await vi.waitFor(() => expect(fixture.componentInstance.loading()).toBe(false));
  fixture.detectChanges();
}
const select = (el: HTMLElement) =>
  instance(el.querySelector("select"), HTMLSelectElement, "version chooser");
const tab = (el: HTMLElement, name: string) =>
  defined(
    instances(el.querySelectorAll('[role="tab"]'), HTMLElement, "section tab").find((t) =>
      text(t).startsWith(name),
    ),
    name + " tab",
  );
/** The label and value of each fact a listed term shows. */
const facts = (item: Element | null | undefined) =>
  [...(item?.querySelectorAll(".version-diff-facts > div") ?? [])].map((fact) => [
    text(fact.querySelector("dt")),
    text(fact.querySelector("dd")),
  ]);
const panel = (el: HTMLElement) => defined(el.querySelector('[role="tabpanel"]'), "section panel");

describe("choosing the versions to compare", () => {
  it("offers every other version the user may read, and starts on the one before", () => {
    expect(comparableVersions(current).map((v) => v["pav:version"])).toEqual(["3.0.0", "1.0.0"]);
    expect(defaultComparison(current)?.["@id"]).toBe(v1["@id"]);
    // The first version has no earlier one, so it starts on the next.
    expect(defaultComparison({ ...v1, versions: current.versions })?.["@id"]).toBe(v2["@id"]);
    // A history without this version still offers its newest readable version.
    expect(defaultComparison({ ...v2, versions: [v3, v1] })?.["@id"]).toBe(v3["@id"]);
    expect(defaultComparison({ ...v2, versions: [v2, hidden] })).toBeUndefined();
  });

  it("orders the pair older first, whichever version was chosen", () => {
    expect(comparisonOrder(current, v1)).toEqual({ before: v1, after: current });
    expect(comparisonOrder(current, v3)).toEqual({ before: current, after: v3 });
  });

  it("encodes both identities in the request", () => {
    expect(diffPath(v2["@id"], v1["@id"])).toBe(
      "/value-constraints/" +
        encodeURIComponent(v2["@id"]) +
        "/diff?against=" +
        encodeURIComponent(v1["@id"]),
    );
    // On a deployment whose base is known, the path takes the UUID and the query the typed selector.
    useDeploymentDomain("metadatacenter.org");
    expect(diffPath(v2["@id"], v1["@id"])).toBe(
      `/value-constraints/${uuid(2)}/diff?against=value-constraints%2F${uuid(1)}`,
    );
    expect(diffPath(v2["@id"], v1["@id"], "hu")).toBe(
      `/value-constraints/${uuid(2)}/diff?against=value-constraints%2F${uuid(1)}&lang=hu`,
    );
  });

  it("accepts the server's comparison and rejects a malformed one", () => {
    expect(validDiff(reply())).toBe(true);
    expect(validDiff({ ...reply(), status: "partial" })).toBe(false);
    expect(validDiff({ ...reply(), addedCount: -1 })).toBe(false);
    expect(validDiff({ ...reply(), added: [{ code: "x" }] })).toBe(false);
    expect(validDiff({ ...reply(), labelsChanged: [{ iri: "x", afterDisplay: 3 }] })).toBe(false);
    expect(validDiff({ ...reply(), diagnostics: undefined })).toBe(false);
  });
});

describe("Compare versions dialog", () => {
  it("opens modally on the previous version and requests its comparison", async () => {
    const { fixture, request, el } = await open(current, async () => ({ data: reply() }));
    expect(defined(el.querySelector("dialog"), "dialog").open).toBe(true);
    expect(el.querySelector("dialog")?.getAttribute("aria-labelledby")).toBe("version-diff-title");
    expect(text(el.querySelector("h2"))).toBe("Compare versions");
    expect(request).toHaveBeenCalledTimes(1);
    expect(request.mock.calls[0]?.[0]).toBe(
      `/value-constraints/${encodeURIComponent(v2["@id"])}/diff?against=${encodeURIComponent(v1["@id"])}&lang=en`,
    );
    expect(request.mock.calls[0]?.[1]).toBe("GET");
    const options = [...select(el).options];
    expect(options.map((o) => text(o))).toEqual(["3.0.0 · Draft", "1.0.0 · Published"]);
    expect(options.find((o) => o.selected)?.value).toBe(v1["@id"]);
    expect(text(el.querySelector(".version-diff-direction"))).toBe(
      "Changes from version 1.0.0 to version 2.0.0",
    );
    expect(fixture.componentInstance.order()).toEqual({ before: v1, after: current });
  });

  it("compares a newer version chosen instead as the later of the two", async () => {
    const { fixture, request, el } = await open(current, async () => ({ data: reply() }));
    const chooser = select(el);
    chooser.value = v3["@id"];
    chooser.dispatchEvent(new Event("change"));
    await settled(fixture);
    expect(request).toHaveBeenCalledTimes(2);
    expect(request.mock.calls[1]?.[0]).toBe(
      `/value-constraints/${encodeURIComponent(v3["@id"])}/diff?against=${encodeURIComponent(v2["@id"])}&lang=en`,
    );
    expect(text(el.querySelector(".version-diff-direction"))).toBe(
      "Changes from version 2.0.0 to version 3.0.0",
    );
  });

  it("abandons a comparison superseded by another choice", async () => {
    const answers: ((value: { data: unknown }) => void)[] = [];
    const { fixture, request } = await open(
      current,
      () => new Promise<{ data: unknown }>((resolve) => answers.push(resolve)),
      false,
    );
    expect(fixture.componentInstance.loading()).toBe(true);
    fixture.componentInstance.choose(v3["@id"]);
    const firstSignal = defined(request.mock.calls[0]?.[4], "first signal");
    expect(firstSignal.aborted).toBe(true);
    answers[1]?.({ data: reply({ addedCount: 9 }) });
    answers[0]?.({ data: reply({ addedCount: 1 }) });
    await settled(fixture);
    expect(fixture.componentInstance.diff()?.addedCount).toBe(9);
  });

  it("summarizes the counts and lists each section, leaving hierarchy path changes out", async () => {
    const { fixture, el } = await open(current, async () => ({ data: reply() }));
    const counts = instances(el.querySelectorAll(".version-diff-counts > div"), HTMLElement, "count");
    expect(counts.map((c) => [text(c.querySelector("dt")), text(c.querySelector("dd"))])).toEqual([
      ["Before total", "120"],
      ["After total", "121"],
      ["Shared", "118"],
      ["Added", "3"],
      ["Removed", "2"],
      ["Newly obsolete", "1"],
      ["Labels changed", "1"],
    ]);
    const tabs = instances(el.querySelectorAll('[role="tab"]'), HTMLElement, "section tab");
    expect(tabs.map((t) => text(t))).toEqual([
      "Added 3",
      "Removed 2",
      "Newly obsolete 1",
      "Labels changed 1",
    ]);
    expect(tab(el, "Added").getAttribute("aria-selected")).toBe("true");
    expect(panel(el).getAttribute("aria-labelledby")).toBe("version-diff-tab-added");

    const added = instances(panel(el).querySelectorAll("li"), HTMLElement, "added term");
    expect(added).toHaveLength(3);
    expect(text(added[0]?.querySelector(".version-diff-term"))).toBe("Epithelial cell");
    expect(facts(added[0])).toEqual([
      ["Code", "0000001"],
      ["System", "http://purl.obolibrary.org/obo/cl.owl"],
      ["IRI", "http://purl.obolibrary.org/obo/CL_0000001"],
    ]);
    expect(text(added[1]?.querySelector(".version-diff-term"))).toBe("No label");

    tab(el, "Removed").click();
    fixture.detectChanges();
    expect(panel(el).getAttribute("aria-labelledby")).toBe("version-diff-tab-removed");
    expect(
      instances(panel(el).querySelectorAll(".version-diff-term"), HTMLElement, "term").map(text),
    ).toEqual(["Goblet cell", "Club cell"]);

    tab(el, "Newly obsolete").click();
    fixture.detectChanges();
    expect(text(panel(el).querySelector(".version-diff-term"))).toBe("Obsolete cell");
    expect(text(panel(el))).toContain("http://purl.obolibrary.org/obo/CL_0000020");

    tab(el, "Labels changed").click();
    fixture.detectChanges();
    const relabelled = defined(panel(el).querySelector("li"), "label change");
    expect(text(relabelled.querySelector(".version-diff-term"))).toBe(
      "Ciliated cell → changed to Multiciliated cell",
    );
    expect(relabelled.querySelector('[aria-hidden="true"]')?.textContent?.trim()).toBe("→");
    expect(facts(relabelled)).toEqual([
      ["Code", "0000030"],
      ["System", "http://purl.obolibrary.org/obo/cl.owl"],
      ["IRI", "http://purl.obolibrary.org/obo/CL_0000030"],
    ]);

    expect(text(el)).not.toContain("CL_HIERARCHY_ROUTE");
    expect(text(el)).not.toMatch(/path/i);
    expect(el.querySelector(".version-diff-truncated")).toBeNull();
    expect(el.querySelector(".version-diff-unchanged")).toBeNull();
  });

  it("opens on the first section with changes", async () => {
    const { el } = await open(current, async () => ({
      data: reply({ addedCount: 0, added: [], removedCount: 0, removed: [] }),
    }));
    expect(tab(el, "Newly obsolete").getAttribute("aria-selected")).toBe("true");
  });

  it("says when each section lists only its first changes", async () => {
    const { el } = await open(current, async () => ({
      data: reply({ truncated: true, addedCount: 1200, removedCount: 800 }),
    }));
    expect(text(el.querySelector(".version-diff-truncated"))).toBe(
      "Showing the first 3 items in each section. The counts include every change.",
    );
    expect(text(tab(el, "Added"))).toBe("Added 1,200");
  });

  it("says when nothing a reviewer sees changed", async () => {
    const { el } = await open(current, async () => ({
      data: reply({
        addedCount: 0,
        removedCount: 0,
        newlyObsoleteCount: 0,
        labelsChangedCount: 0,
        added: [],
        removed: [],
        newlyObsolete: [],
        labelsChanged: [],
        sharedCount: 120,
        afterTotal: 120,
      }),
    }));
    expect(text(el.querySelector(".version-diff-unchanged"))).toBe(
      "No term membership or label changes.",
    );
    expect(el.querySelector('[role="tablist"]')).toBeNull();
    expect(el.querySelectorAll(".version-diff-counts > div")).toHaveLength(7);
  });

  it("explains an unavailable comparison with its diagnostics and the term limit", async () => {
    const { el } = await open(current, async () => ({
      data: reply({
        status: "unavailable",
        totalCapped: true,
        beforeTotal: 50000,
        diagnostics: ["Expansion of the before version reached the 50000-term limit."],
      }),
    }));
    const notice = defined(el.querySelector(".version-diff-unavailable"), "unavailable notice");
    expect(text(notice)).toContain("The terms of these versions cannot be compared at the moment.");
    expect(text(notice)).toContain("more than 50,000 terms");
    const diagnostic = defined(notice.querySelector("li"), "diagnostic");
    expect(text(diagnostic)).toBe("Expansion of the before version reached the 50000-term limit.");
    expect(diagnostic.getAttribute("lang")).toBe("en");
    expect(el.querySelector(".version-diff-counts")).toBeNull();
    expect(el.querySelector('[role="tablist"]')).toBeNull();
  });

  it("shows a failed request with a retry", async () => {
    let fail = true;
    const { fixture, request, el } = await open(current, async () => {
      if (fail) throw new HttpError(503, "The terminology service is unavailable.");
      return { data: reply() };
    });
    const alert = defined(el.querySelector('[role="alert"]'), "alert");
    expect(text(alert)).toContain("The terminology service is unavailable.");
    fail = false;
    defined(alert.querySelector("button"), "retry").click();
    await settled(fixture);
    expect(request).toHaveBeenCalledTimes(2);
    expect(el.querySelector('[role="alert"]')).toBeNull();
    expect(el.querySelectorAll(".version-diff-counts > div")).toHaveLength(7);
  });

  it("says that only a coded value constraint can be compared when the server refuses one", async () => {
    const { el } = await open(current, async () => {
      throw new HttpError(400, "Value constraint is not coded");
    });
    expect(text(el.querySelector(".version-diff-uncoded"))).toBe(
      "Only a value constraint whose values are controlled terms can be compared with another version.",
    );
    expect(el.querySelector('[role="alert"]')).toBeNull();
  });

  it("reports a reply it cannot read", async () => {
    const { el } = await open(current, async () => ({ data: { status: "complete" } }));
    expect(text(el.querySelector('[role="alert"]'))).toContain(
      "The server sent an answer CEDAR cannot read.",
    );
  });

  it("asks nothing of the server when no other version can be read", async () => {
    const { request, el } = await open({ ...v2, versions: [v2, hidden] }, async () => ({
      data: reply(),
    }));
    expect(request).not.toHaveBeenCalled();
    expect(el.querySelector("select")).toBeNull();
    expect(text(el)).toContain("This value constraint has no other version you can open.");
  });

  it("closes on Escape and on its close button", async () => {
    const { fixture, el } = await open(current, async () => ({ data: reply() }));
    const closed = vi.fn();
    fixture.componentInstance.closed.subscribe(closed);
    const dialog = defined(el.querySelector("dialog"), "dialog");
    const cancel = new Event("cancel", { cancelable: true });
    dialog.dispatchEvent(cancel);
    expect(cancel.defaultPrevented).toBe(true);
    instance(el.querySelector(".dialog-close"), HTMLButtonElement, "close").click();
    expect(closed).toHaveBeenCalledTimes(2);
  });

  it("reads in Hungarian", async () => {
    TestBed.configureTestingModule({ providers: provideWorkspaceTranslations("hu") });
    const { el } = await open(current, async () => ({ data: reply({ truncated: true }) }));
    expect(text(el.querySelector("h2"))).toBe("Verziók összehasonlítása");
    expect(text(tab(el, "Hozzáadva"))).toBe("Hozzáadva 3");
    expect(text(el.querySelector(".version-diff-truncated"))).toBe(
      "Szakaszonként az első 3 elem látható. A számok minden változást tartalmaznak.",
    );
  });
});

describe("Compare versions in the Version tab", () => {
  const folder: Resource = {
    "@id": "https://repo.metadatacenter.org/folders/00000000-0000-4000-8000-000000000001",
    resourceType: "folder",
    "schema:name": "Lab Study",
    currentUserPermissions: { capabilities: ["readResource", "createInFolder"] },
  };
  async function render(datatype: string | Error, report: Resource = current) {
    const request = vi.fn<Request>(async (path: string) => {
      if (path.includes("/contents") || path.includes("/search"))
        return { data: { resources: [v2], totalCount: 1, pathInfo: [folder] } };
      if (path.endsWith("/references"))
        return { data: { totalCount: 0, restrictedCount: 0, references: [] } };
      if (path.includes("/diff?")) return { data: reply() };
      if (path.startsWith("/value-constraints/")) {
        if (datatype instanceof Error) throw datatype;
        return { data: { "@id": v2["@id"], _valueConstraints: { datatype } } };
      }
      return { data: folder };
    });
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      imports: [Workspace],
      providers: [
        ...provideWorkspaceTranslations("en"),
        provideRouter([]),
        {
          provide: Backend,
          useValue: {
            init: vi.fn<() => Promise<boolean>>().mockResolvedValue(true),
            request,
            report: vi.fn(async () => ({ data: { ...report, pathInfo: [folder, report] } })),
            profile: { homeFolderId: folder["@id"] },
            config: testConfig({ resourceRestAPI: "https://resource.metadatacenter.org" }),
          },
        },
      ],
    });
    const fixture = TestBed.createComponent(Workspace);
    fixture.detectChanges();
    await vi.waitFor(() => expect(fixture.componentInstance.currentFolder()).toBeDefined());
    await fixture.componentInstance.select(v2, "version");
    await vi.waitFor(() => expect(fixture.componentInstance.vcDatatype()).not.toBeUndefined());
    fixture.detectChanges();
    return { fixture, request, el: host(fixture) };
  }
  const offer = (el: HTMLElement) =>
    [...el.querySelectorAll<HTMLButtonElement>(".compare-versions button")].find(
      (b) => text(b) === "Compare versions…",
    );

  it("offers the comparison for a coded value constraint and opens it on the previous version", async () => {
    const { fixture, request, el } = await render("iri");
    const button = defined(offer(el), "Compare versions button");
    button.click();
    fixture.detectChanges();
    const opened = defined(fixture.componentInstance.dialog(), "open dialog");
    expect(opened.action).toBe("compare-versions");
    expect(opened.resource?.["@id"]).toBe(v2["@id"]);
    expect(opened.folder).toBe(folder["@id"]);
    await vi.waitFor(() =>
      expect(request.mock.calls.map((call) => call[0])).toContain(
        `/value-constraints/${encodeURIComponent(v2["@id"])}/diff?against=${encodeURIComponent(v1["@id"])}&lang=en`,
      ),
    );
    fixture.detectChanges();
    expect(el.querySelector("cedar-version-diff-dialog dialog")).not.toBeNull();
    // The offer is for value constraints alone; a template's history never carries it.
    expect(fixture.componentInstance.comparisonOffered({ ...current, resourceType: "template" })).toBe(
      false,
    );
  });

  it("withholds the comparison from a value constraint known not to be coded", async () => {
    const { el } = await render("xsd:string");
    expect(el.querySelector(".previous-versions")).not.toBeNull();
    expect(offer(el)).toBeUndefined();
  });

  it("keeps the comparison when the document could not be read, for the server to settle", async () => {
    const { el } = await render(new HttpError(503, "Unavailable"));
    expect(offer(el)).toBeDefined();
  });

  it("withholds the comparison when no other version can be read", async () => {
    const { el } = await render("iri", { ...v2, versions: [v2, hidden] });
    expect(offer(el)).toBeUndefined();
  });
});
