import { Confirmation } from "./confirmation";
import { EMPTY, Subject } from "rxjs";
import { TestBed } from "@angular/core/testing";
import { ElementRef, Provider } from "@angular/core";
import {
  ActivatedRoute,
  Router,
  convertToParamMap,
  UrlSegment,
  UrlSegmentGroup,
} from "@angular/router";
import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from "vitest";
import {
  MetadataEditor,
  metadataKey,
  metadataFieldLabelParts,
  metadataFieldHidden,
  metadataWarningMessage,
  workspaceReturn,
} from "./metadata-editor";
import { metadataRoute } from "./metadata-route";
import { Backend, HttpError } from "./backend.service";
import { CeeLoader } from "./cee-loader";
import { provideWorkspaceTranslations } from "./i18n";
import { useDeploymentDomain } from "./resource-address";
import { defined } from "../testing/defined";
import { deferredCall } from "../testing/deferred";
import { ceeJsonObject, isJsonObject, jsonObject } from "../testing/json-object";
import type { CedarEmbeddableEditorElement, CeeSaveSnapshot } from "cedar-embeddable-editor";

/** What the resource server answers a request with, as the page reads it. */
interface Reply {
  data: Record<string, unknown>;
  etag?: string | null;
}
type Request = (path: string, method?: string, body?: unknown, etag?: string | null) => Promise<Reply>;

/** A label as the page shows it, its parts run together. */
const labelText = (...label: Parameters<typeof metadataFieldLabelParts>): string =>
  metadataFieldLabelParts(...label)
    .map(({ text }) => text)
    .join("");

describe("Modern metadata host", () => {
  let api: {
    init: Mock<() => Promise<boolean>>;
    request: Mock<Request>;
    profile: { homeFolderId: string };
  };
  let cee: CedarEmbeddableEditorElement;
  let host: MetadataEditor;
  let providers: Provider[];
  let address: ReturnType<typeof vi.fn>;
  let route: {
    snapshot: {
      paramMap: ReturnType<typeof convertToParamMap>;
      queryParamMap: ReturnType<typeof convertToParamMap>;
    };
  };
  const template = {
    "@id": "template-id",
    "schema:name": "Study",
    "schema:description": "Study description",
  };
  // A create is sent under an identity minted on the deployment's base and answered with it.
  const created = (body: unknown) => String(jsonObject(body, "created instance")["@id"]);
  const createdPath = /^\/template-instances\/([0-9a-f-]{36})\?folder_id=folder$/;
  beforeEach(() => {
    useDeploymentDomain("example");
    api = {
      init: vi.fn().mockResolvedValue(true),
      profile: { homeFolderId: "home" },
      request: vi.fn<Request>(async (path, method = "GET", body) => {
        if (method !== "GET")
          return {
            data: { "@id": (isJsonObject(body) ? body["@id"] : undefined) ?? "instance-id" },
            etag: '"i2"',
          };
        if (path === "/templates/template-id")
          return { data: template, etag: '"t1"' };
        if (path === "/template-instances/instance-id")
          return {
            data: {
              "@id": "instance-id",
              "schema:isBasedOn": "template-id",
              "schema:name": "Saved metadata",
            },
            etag: '"i1"',
          };
        return {
          data: {
            currentUserPermissions: {
              capabilities: ["updateResource", "createInFolder"],
            },
          },
          etag: '"g1"',
        };
      }),
    };
    address = vi.fn().mockResolvedValue(true);
    route = {
      snapshot: {
        paramMap: convertToParamMap({ mode: "create", id: "template-id" }),
        queryParamMap: convertToParamMap({
          folderId: "folder",
          returnTo: "/dashboard?search=Study",
        }),
      },
    };
    providers = [
      { provide: Backend, useValue: api },
      { provide: ActivatedRoute, useValue: route },
      { provide: Router, useValue: { navigateByUrl: address, events: EMPTY } },
      {
        provide: CeeLoader,
        useValue: { load: vi.fn().mockResolvedValue(undefined), mountEditor: () => cee },
      },
    ];
    TestBed.configureTestingModule({ providers });
    cee = document.createElement("cedar-embeddable-editor");
    Object.defineProperty(cee, "currentMetadata", {
      value: { Notes: { "@value": "initial" } },
      writable: true,
    });
    Object.assign(cee, { captureSave: () => ({metadata: structuredClone(cee.currentMetadata), needsElementIds: false, acknowledge: () => { throw new Error("Unexpected acknowledgement"); }}) });
    Object.defineProperty(cee, "dataQualityReport", {
      value: {
        isValid: true,
        requiredFieldValueCount: 0,
        nonNullRequiredFieldValueCount: 0,
        problems: [],
      },
      writable: true,
    });
    host = TestBed.runInInjectionContext(() => new MetadataEditor());
    host.editorHost = new ElementRef(document.createElement("div"));
    host.editor = new ElementRef(cee);
    vi.stubGlobal("fetch", vi.fn(async () => new Response("{}")));
  });
  afterEach(() => {
    useDeploymentDomain(null);
    host.ngOnDestroy();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });
  async function edit() {
    route.snapshot.paramMap = convertToParamMap({
      mode: "edit",
      id: "instance-id",
    });
    await host.ngAfterViewInit();
  }
  it.each(["saved", "unchanged", "conflict", "read failed", "permission lost", "missing revision", "wrong identity"])(
    "checks an unconfirmed update (%s) without replacing the current form", async outcome => {
      await edit();
      const original = defined(api.request.getMockImplementation(), "server");
      let submitted: Record<string, unknown> = {};
      let recovery = false;
      api.request.mockImplementation(async (path, method = "GET", body) => {
        if (method === "PUT") { submitted = structuredClone(jsonObject(body, "written instance")); throw new Error("Lost reply"); }
        if (!recovery || path.endsWith("/report")) {
          if (recovery && outcome === "permission lost") return {data: {currentUserPermissions: {capabilities: []}}};
          return original(path, method);
        }
        if (outcome === "read failed") throw new Error("Offline");
        if (outcome === "unchanged") return original(path, method);
        return {data: {...submitted,
          ...(outcome === "conflict" ? {Notes: {"@value": "Other author"}} : {}),
          ...(outcome === "wrong identity" ? {"@id": "wrong"} : {}),
          "pav:lastUpdatedOn": "new"}, etag: outcome === "missing revision" ? null : '\"confirmed\"'};
      });
      cee.currentMetadata["Notes"] = {"@value": "Submitted"};
      host.changed(); await host.save();
      expect(host.canCheckSave()).toBe(true);
      expect(host.state.reloadRequired()).toBe(true);
      cee.currentMetadata["Notes"] = {"@value": "Newer"}; host.name = "Newer name"; host.changed();
      const form = cee.templateAndInstanceObject;
      recovery = true;
      await host.checkSaveStatus();
      // The check has ended, whatever it found.
      expect(host.state.report.find(op => op.scope === "recovery")?.status).not.toBe("pending");
      expect(cee.currentMetadata["Notes"]).toEqual({"@value": "Newer"});
      expect(cee.templateAndInstanceObject).toBe(form);
      expect(host.dirty()).toBe(true);
      expect(host.state.reloadRequired()).toBe(!["saved", "unchanged"].includes(outcome));
      expect(host.canCheckSave()).toBe(!["saved", "unchanged"].includes(outcome));
      if (["saved", "unchanged"].includes(outcome)) {
        api.request.mockResolvedValue({data: {"@id": "instance-id"}, etag: '\"next\"'});
        await host.save();
        expect(api.request.mock.lastCall?.[3]).toBe(outcome === "saved" ? '\"confirmed\"' : '\"i1\"');
      } else {
        const calls = api.request.mock.calls.length;
        await host.save(); expect(api.request.mock.calls.length).toBe(calls);
      }
    },
  );
  it("keeps edits made during a recovery read and rejects results after disposal", async () => {
    await edit();
    const original = defined(api.request.getMockImplementation(), "server");
    let submitted: Record<string, unknown> = {};
    api.request.mockImplementation(async (path, method = "GET", body) => {
      if (method === "PUT") {submitted = structuredClone(jsonObject(body, "written instance")); throw new Error("Lost reply");}
      return original(path, method);
    });
    await host.save();
    const lookup = deferredCall<Reply>("save status lookup");
    api.request.mockImplementation((path) => path.endsWith("/report") ? original(path) : lookup.answer());
    const checking = host.checkSaveStatus();
    expect(host.checkingSave()).toBe(true);
    await host.checkSaveStatus();
    cee.currentMetadata["Notes"] = {"@value": "During recovery"}; host.changed();
    host.ngOnDestroy();
    lookup.resolve({data: submitted, etag: '\"confirmed\"'});
    await checking;
    expect(cee.currentMetadata["Notes"]).toEqual({"@value": "During recovery"});
    expect(host.state.reloadRequired()).toBe(true);
  });
  it("acknowledges newly minted element IDs only after the recovered values match", async () => {
    const original = defined(api.request.getMockImplementation(), "server");
    api.request.mockImplementation(async (path, method = "GET") => path === "/templates/template-id"
      ? {data: {...template, properties: {Element: {"@type": "https://schema.metadatacenter.org/core/TemplateElement", properties: {}}}}}
      : original(path, method));
    await edit();
    cee.currentMetadata["Element"] = {"@id": null, Answer: {"@value": "Submitted"}};
    const snapshot = structuredClone(cee.currentMetadata);
    const acknowledge = vi.fn<CeeSaveSnapshot["acknowledge"]>((stored) => {
      const element = ceeJsonObject(stored["Element"], "stored element");
      jsonObject(cee.currentMetadata["Element"], "element instance")["@id"] = element["@id"];
      return {...snapshot, Element: element};
    });
    Object.assign(cee, {captureSave: () => ({metadata: snapshot, needsElementIds: true, acknowledge})});
    let submitted: Record<string, unknown> = {};
    api.request.mockImplementation(async (path, method = "GET", body) => {
      if (method === "PUT") {submitted = structuredClone(jsonObject(body, "written instance")); throw new Error("Lost reply");}
      if (path.endsWith("/report")) return original(path, method);
      return {data: {...submitted, Element: {"@id": "urn:minted", Answer: {"@value": "Submitted"}}}, etag: '\"confirmed\"'};
    });
    host.changed(); await host.save();
    cee.currentMetadata["Element"] = {"@id": null, Answer: {"@value": "Newer"}};
    await host.checkSaveStatus();
    expect(acknowledge).toHaveBeenCalledOnce();
    expect(cee.currentMetadata["Element"]).toEqual({"@id": "urn:minted", Answer: {"@value": "Newer"}});
    expect(host.dirty()).toBe(true); expect(host.state.reloadRequired()).toBe(false);
  });
  // A form restored after the save, and edited since, refuses the identities the save minted.
  it("adopts a confirmed update whose form refuses its minted element IDs, and stops checking", async () => {
    const original = defined(api.request.getMockImplementation(), "server");
    api.request.mockImplementation(async (path, method = "GET") => path === "/templates/template-id"
      ? {data: {...template, properties: {Element: {"@type": "https://schema.metadatacenter.org/core/TemplateElement", properties: {}}}}}
      : original(path, method));
    await edit();
    cee.currentMetadata["Element"] = {"@id": null, Answer: {"@value": "Submitted"}};
    const snapshot = structuredClone(cee.currentMetadata);
    const acknowledge = vi.fn(() => { throw new Error("The form no longer holds the submission"); });
    Object.assign(cee, {captureSave: () => ({metadata: snapshot, needsElementIds: true, acknowledge})});
    let submitted: Record<string, unknown> = {};
    api.request.mockImplementation(async (path, method = "GET", body) => {
      if (method === "PUT") {submitted = structuredClone(jsonObject(body, "written instance")); throw new Error("Lost reply");}
      if (path.endsWith("/report")) return original(path, method);
      return {data: {...submitted, Element: {"@id": "urn:minted", Answer: {"@value": "Submitted"}}}, etag: '\"confirmed\"'};
    });
    host.changed(); await host.save();
    cee.currentMetadata["Element"] = {"@id": null, Answer: {"@value": "Newer"}};
    await host.checkSaveStatus();
    expect(acknowledge).toHaveBeenCalledOnce();
    expect(host.error()).toBe(
      "Saved, but the stored element identifiers could not be confirmed. Your current edits remain in the editor. Reload metadata before saving again.",
    );
    expect(host.notice()).toBe("Saved. You have further unsaved changes.");
    expect(host.state.reloadRequired()).toBe(true);
    expect(host.canCheckSave()).toBe(false);
    expect(cee.currentMetadata["Element"]).toEqual({"@id": null, Answer: {"@value": "Newer"}});
    const calls = api.request.mock.calls.length;
    await host.checkSaveStatus();
    await host.save();
    expect(api.request).toHaveBeenCalledTimes(calls);
  });
  // CEE writes the creation provenance of an instance it never saved as null, and the form created
  // on this page keeps writing it so. The server keeps the provenance it stamped at creation.
  it("confirms a lost update to an instance created on this page", async () => {
    Object.assign(cee.currentMetadata, {"pav:createdOn": null, "pav:createdBy": null});
    await host.ngAfterViewInit();
    await host.save();
    const id = created(defined(api.request.mock.lastCall, "create")[2]);
    const path = `/template-instances/${id.split("/").at(-1)}`;
    const original = defined(api.request.getMockImplementation(), "server");
    let stored: Record<string, unknown> = {};
    api.request.mockImplementation(async (requested, method = "GET", body) => {
      if (method === "PUT") {
        stored = {...structuredClone(jsonObject(body, "written instance")), "pav:createdOn": "2026-12-06T10:00:00-08:00",
          "pav:createdBy": "https://metadatacenter.org/users/owner", "pav:lastUpdatedOn": "2026-12-06T10:05:00-08:00"};
        throw new HttpError(0, "Lost reply");
      }
      if (requested === path) return {data: structuredClone(stored), etag: '\"i3\"'};
      return original(requested, method);
    });
    cee.currentMetadata["Notes"] = {"@value": "Second save"}; host.changed();
    await host.save();
    expect(host.canCheckSave()).toBe(true);
    expect(stored["pav:createdOn"]).toBe("2026-12-06T10:00:00-08:00");
    await host.checkSaveStatus();
    expect(host.error()).toBe("");
    expect(host.notice()).toBe(
      "The stored version matches your submitted changes. Your current edits have been kept.",
    );
    expect(host.state.reloadRequired()).toBe(false);
    expect(host.canCheckSave()).toBe(false);
  });
  it.each([401,403])("rechecks access after %s without replacing the refused metadata draft", async status => {
    await edit();
    const original = defined(api.request.getMockImplementation(), "server");
    let allowed = false;
    api.request.mockImplementation(async (path, method = "GET") => {
      if (method === "PUT") throw new HttpError(status, "Access refused");
      if (!allowed && path.endsWith("/report")) return {data: {currentUserPermissions: {capabilities: []}}};
      return original(path, method);
    });
    host.name = "Refused name"; host.changed(); await host.save();
    expect(host.canRecheckAccess()).toBe(true); expect(host.canCheckSave()).toBe(false);
    await host.checkSaveStatus(); expect(host.state.reloadRequired()).toBe(true);
    allowed = true; host.name = "Newer name"; host.changed();
    await host.checkSaveStatus();
    expect(host.name).toBe("Newer name"); expect(host.dirty()).toBe(true);
    expect(host.canRecheckAccess()).toBe(false); expect(host.state.reloadRequired()).toBe(false);
    api.request.mockResolvedValue({data: {"@id": "instance-id"}, etag: '\"next\"'});
    await host.save(); expect(api.request.mock.lastCall?.[3]).toBe('\"i1\"');
  });
  it("restored access cannot attach a new revision to an unreconciled draft", async () => {
    await edit();
    api.request.mockRejectedValue(new HttpError(403, "Access refused"));
    host.name = "My draft"; host.changed(); await host.save();
    api.request.mockImplementation(async path => path.endsWith("/report")
      ? {data: {currentUserPermissions: {capabilities: ["updateResource"]}}}
      : {data: {"@id": "instance-id", "schema:name": "Other author", "schema:isBasedOn": "template-id"}, etag: '\"other\"'});
    await host.checkSaveStatus();
    expect(host.name).toBe("My draft"); expect(host.state.reloadRequired()).toBe(true);
    expect(host.canRecheckAccess()).toBe(true);
  });
  it("configures CEE once after permissions and starts clean", async () => {
    await host.ngAfterViewInit();
    expect(cee.config.readOnlyMode).toBe(false);
    expect(cee.templateObject).toEqual(template);
    expect(host.name).toBe("Study metadata");
    expect(host.returnTo).toBe("/dashboard?search=Study");
    expect(host.loading()).toBe(false);
    expect(host.dirty()).toBe(false);
  });
  it.each([
    ["a template", "create", "CEDAR cannot read this template, so metadata cannot be entered for it."],
    ["metadata", "edit", "CEDAR cannot read this metadata or its template, so it cannot be shown."],
  ])("says so when CEE refuses %s it cannot read, and offers no retry", async (_what, mode, message) => {
    // CEE holds no artifact after refusing one, so its metadata stays empty.
    Object.assign(cee, { currentMetadata: {} });
    if (mode === "edit") await edit();
    else await host.ngAfterViewInit();
    expect(host.state.loadFailed()).toBe(true);
    expect(host.unreadable()).toBe(true);
    expect(host.error()).toBe(message);
    expect(host.saveStatus).toBe("Metadata.LoadFailed");
  });
  it("shows a new untouched instance as unmodified until it is edited", async () => {
    await host.ngAfterViewInit();
    expect(host.saveStatus).toBe("Metadata.UnmodifiedStatus");
    expect(host.dirty()).toBe(false);
    host.name = "Changed";
    host.changed();
    expect(host.saveStatus).toBe("Metadata.ModifiedStatus");
    await host.save();
    expect(host.saveStatus).toBe("Metadata.SavedStatus");
    expect(host.dirty()).toBe(false);
  });
  it("shows an existing artifact as unmodified until it is saved here", async () => {
    await edit();
    expect(host.saveStatus).toBe("Metadata.UnmodifiedStatus");
    expect(host.dirty()).toBe(false);
    host.name = "Changed";
    host.changed();
    expect(host.saveStatus).toBe("Metadata.ModifiedStatus");
    await host.save();
    expect(host.saveStatus).toBe("Metadata.SavedStatus");
  });
  it("passes the active language to CEE with English as its fallback", async () => {
    await host.ngAfterViewInit();
    expect(cee.config.wrapFieldNames).toBe(true);
    expect(cee.config.showTemplateDescription).toBe(true);
    expect(cee.config.defaultLanguage).toBe("en");
    expect(cee.config.fallbackLanguage).toBe("en");
  });
  it("passes Hungarian to CEE when Workspace shows Hungarian", async () => {
    host.ngOnDestroy();
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      providers: [...providers, ...provideWorkspaceTranslations("hu")],
    });
    host = TestBed.runInInjectionContext(() => new MetadataEditor());
    host.editorHost = new ElementRef(document.createElement("div"));
    host.editor = new ElementRef(cee);
    await host.ngAfterViewInit();
    expect(cee.config.defaultLanguage).toBe("hu");
    expect(cee.config.fallbackLanguage).toBe("en");
    expect(host.name).toBe("Study – metaadatok");
  });
  it("loads an instance and its template into a read-only editor for viewers", async () => {
    const original = defined(api.request.getMockImplementation(), "server");
    api.request.mockImplementation(async (path) =>
      path.endsWith("/report")
        ? {
            data: { currentUserPermissions: { capabilities: [] } },
            etag: '"g1"',
          }
        : original(path),
    );
    await edit();
    expect(cee.config.readOnlyMode).toBe(true);
    expect(cee.templateAndInstanceObject.templateObject).toEqual(template);
    const calls = api.request.mock.calls.length;
    await host.save();
    expect(api.request).toHaveBeenCalledTimes(calls);
  });
  it("fails closed on an unreadable permissions report", async () => {
    api.request.mockRejectedValue(new Error("Forbidden"));
    await edit();
    expect(host.writable()).toBe(false);
    expect(host.error()).toBe("Forbidden");
    expect(cee.config).toBeUndefined();
  });
  it("tracks metadata and name edits and their exact reverts", async () => {
    await host.ngAfterViewInit();
    cee.currentMetadata["Notes"] = { "@value": "new" };
    cee.dispatchEvent(new Event("change"));
    expect(host.dirty()).toBe(true);
    cee.currentMetadata["Notes"] = { "@value": "initial" };
    host.changed();
    expect(host.dirty()).toBe(false);
    host.name = "Renamed";
    host.changed();
    expect(host.dirty()).toBe(true);
    host.name = "Study metadata";
    host.changed();
    expect(host.dirty()).toBe(false);
  });
  it("preserves the description through creation, subsequent saves and reopening", async () => {
    let stored: Record<string, unknown> = {};
    const original = defined(api.request.getMockImplementation(), "server");
    api.request.mockImplementation(async (path, method = "GET", body) => {
      if (method === "PUT") {
        stored = structuredClone(jsonObject(body, "written instance"));
        return { data: { "@id": stored["@id"] }, etag: '"saved"' };
      }
      if (path.startsWith("/template-instances/") && !path.endsWith("/report"))
        return { data: structuredClone(stored), etag: '"saved"' };
      return original(path, method, body);
    });
    cee.currentMetadata["schema:description"] = "";
    await host.ngAfterViewInit();
    await host.save();
    expect(stored["schema:description"]).toBe("Study description");
    expect(cee.currentMetadata["schema:description"]).toBe("");
    expect(host.dirty()).toBe(false);

    // A subsequent field edit must retain the host description too.
    cee.currentMetadata["Notes"] = { "@value": "Edited after create" };
    host.changed();
    await host.save();
    expect(stored["schema:description"]).toBe("Study description");

    // Reopen the server's saved document, as CEE's instance input does.
    host.ngOnDestroy();
    Object.assign(cee, { currentMetadata: structuredClone(stored) });
    route.snapshot.paramMap = convertToParamMap({
      mode: "edit", id: defined(String(stored["@id"]).split("/").pop(), "instance key"),
    });
    host = TestBed.runInInjectionContext(() => new MetadataEditor());
    host.editorHost = new ElementRef(document.createElement("div"));
    host.editor = new ElementRef(cee);
    await host.ngAfterViewInit();
    expect(host.error()).toBe("");
    expect(host.dirty()).toBe(false);
    expect(cee.currentMetadata["Notes"]).toEqual({ "@value": "Edited after create" });
  });
  it.each(["", "Imported instance description"])(
    "preserves the stored description %j when saving", async description => {
      const original = defined(api.request.getMockImplementation(), "server");
      api.request.mockImplementation(async (path, method = "GET", body) => {
        const reply = await original(path, method, body);
        if (path === "/template-instances/instance-id" && method === "GET")
          return { ...reply, data: { ...reply.data, "schema:description": description } };
        return reply;
      });
      cee.currentMetadata["schema:description"] = "";
      await edit();
      await host.save();
      const submitted = jsonObject(defined(api.request.mock.lastCall, "save")[2], "submitted instance");
      expect(submitted["schema:description"]).toBe(description);
      expect(Object.hasOwn(submitted, "schema:description")).toBe(true);
    },
  );
  it("creates once under a minted identity, then updates with each returned ETag without resetting CEE", async () => {
    await host.ngAfterViewInit();
    cee.currentMetadata["schema:description"] = "";
    const input = cee.templateObject;
    await host.save();
    const [path, method, body, etag] = defined(api.request.mock.lastCall, "create");
    const uuid = createdPath.exec(path)?.[1];
    expect(uuid).toBeDefined();
    expect([method, etag]).toEqual(["PUT", null]);
    expect(body).toMatchObject({
      "@id": `https://repo.example/template-instances/${uuid}`,
      "schema:name": "Study metadata",
      "schema:isBasedOn": "template-id",
      "schema:description": "Study description",
    });
    expect(address).toHaveBeenCalledWith(
      expect.stringMatching(new RegExp(`^/instances/edit/${uuid}\\?.*returnTo=`)),
      { replaceUrl: true },
    );
    api.request.mockImplementation(async (_path, _method, sent) => ({ data: { "@id": created(sent) }, etag: '"i3"' }));
    await host.save();
    expect(api.request).toHaveBeenLastCalledWith(
      `/template-instances/${uuid}`,
      "PUT",
      expect.objectContaining({ "@id": created(body), "schema:description": "Study description" }),
      '"i2"',
    );
    await host.save();
    expect(api.request.mock.lastCall?.[3]).toBe('"i3"');
    expect(jsonObject(api.request.mock.lastCall?.[2], "submitted instance")["schema:description"]).toBe("Study description");
    expect(cee.templateObject).toBe(input);
    expect(cee.templateAndInstanceObject).toBeUndefined();
  });
  it.each([
    ['"saved"', '"saved"'],
    ['"1--gzip--gzip"', '"1--gzip"'],
    ['"1-resource-record--gzip"', '"1"'],
  ])("adopts element IDs from the saved revision (%s / %s) and keeps newer edits dirty", async (writeTag, readTag) => {
    await host.ngAfterViewInit();
    cee.currentMetadata["Element"] = {"@id": null};
    const submitted = structuredClone(cee.currentMetadata);
    const acknowledge = vi.fn<CeeSaveSnapshot["acknowledge"]>((stored) => {
      const element = defined(stored["Element"], "stored element");
      cee.currentMetadata["Element"] = element;
      return {...submitted, Element: element};
    });
    Object.assign(cee, {captureSave: () => ({metadata: submitted, needsElementIds: true, acknowledge})});
    let id = "";
    api.request.mockImplementation(async (_path, method = "GET", body) => {
      if (method === "PUT") {
        cee.currentMetadata["Notes"] = {"@value": "newer edit"};
        id = created(body);
        return {data: {"@id": id}, etag: writeTag};
      }
      return {data: {"@id": id, Element: {"@id": "urn:element"}}, etag: readTag};
    });
    await host.save();
    expect(acknowledge).toHaveBeenCalledOnce();
    expect(cee.currentMetadata["Notes"]).toEqual({"@value": "newer edit"});
    expect(cee.currentMetadata["Element"]).toEqual({"@id": "urn:element"});
    expect(host.dirty()).toBe(true);
    expect(host.state.reloadRequired()).toBe(false);
    expect(host.error()).toBe("");
  });
  it.each([true, false])(
    "binds element IDs through the stored instance when a lost create is found (identities readable: %s)",
    async (readable) => {
      await host.ngAfterViewInit();
      cee.currentMetadata["Element"] = {"@id": null};
      const submitted = structuredClone(cee.currentMetadata);
      const acknowledge = vi.fn<CeeSaveSnapshot["acknowledge"]>((stored) => {
        if (!readable) throw new Error("Invalid identities");
        const element = defined(stored["Element"], "stored element");
        cee.currentMetadata["Element"] = element;
        return {...submitted, Element: element};
      });
      Object.assign(cee, {captureSave: () => ({metadata: submitted, needsElementIds: true, acknowledge})});
      let stored: Record<string, unknown> | undefined;
      api.request.mockImplementation(async (path, method = "GET", body) => {
        if (method === "PUT") {
          stored = {...structuredClone(jsonObject(body, "written instance")), Element: {"@id": "urn:element"}};
          throw new HttpError(503, "No reply");
        }
        if (path.endsWith("/report"))
          return {data: {currentUserPermissions: {capabilities: ["updateResource"]}}, etag: '"g1"'};
        if (path.startsWith("/template-instances/")) return {data: defined(stored, "stored instance"), etag: '"1"'};
        return {data: template, etag: '"t1"'};
      });
      await host.save();
      expect(host.canCheckSave()).toBe(true);
      cee.currentMetadata["Notes"] = {"@value": "newer edit"};
      host.changed();
      await host.checkSaveStatus();
      expect(acknowledge).toHaveBeenCalledWith(stored);
      expect(host.state.uncertainCreation()).toBe(false);
      expect(host.canCheckSave()).toBe(false);
      expect(cee.currentMetadata["Notes"]).toEqual({"@value": "newer edit"});
      expect(host.dirty()).toBe(true);
      expect(address).toHaveBeenLastCalledWith(
        expect.stringContaining("/instances/edit/" + String(defined(stored, "stored instance")["@id"]).split("/").at(-1) + "?"),
        {replaceUrl: true},
      );
      // Identities that cannot be bound leave a reload to do before the next save.
      expect(host.state.reloadRequired()).toBe(!readable);
      expect(host.error()).toBe(readable ? "" : "Saved, but the stored element identifiers could not be confirmed. Your current edits remain in the editor. Reload metadata before saving again.");
      expect(cee.currentMetadata["Element"]).toEqual({"@id": readable ? "urn:element" : null});
    },
  );
  it.each(["unavailable", "different revision", "different compressed revision", "weak revision", "invalid identities"])(
    "keeps the draft and blocks another write when identity readback is %s", async (failure) => {
      await host.ngAfterViewInit();
      cee.currentMetadata["Element"] = {"@id": null};
      host.changed();
      const acknowledge = vi.fn(() => { throw new Error("Invalid identities"); });
      Object.assign(cee, {captureSave: () => ({metadata: structuredClone(cee.currentMetadata), needsElementIds: true, acknowledge})});
      let id = "";
      api.request.mockImplementation(async (_path, method = "GET", body) => {
        if (method === "PUT") {
          cee.currentMetadata["Notes"] = {"@value": "newer edit"};
          id = created(body);
          return {data: {"@id": id}, etag: '"1--gzip--gzip"'};
        }
        if (failure === "unavailable") throw new Error("Network error");
        const tag = failure === "different revision" ? '"2"'
          : failure === "different compressed revision" ? '"2--gzip"'
          : failure === "weak revision" ? 'W/"1"' : '"1--gzip"';
        return {data: {"@id": id}, etag: tag};
      });
      await host.save();
      expect(host.error()).toContain("Saved, but");
      expect(host.state.reloadRequired()).toBe(true);
      expect(host.state.uncertainCreation()).toBe(false);
      // The save stands, and a check of the stored instance can bind its identities.
      expect(host.canCheckSave()).toBe(true);
      expect(host.dirty()).toBe(true);
      expect(cee.currentMetadata["Element"]).toEqual({"@id": null});
      expect(address).toHaveBeenCalledWith(expect.stringContaining(`/instances/edit/${id.split("/").at(-1)}?`), {replaceUrl:true});
      if (failure !== "invalid identities") expect(acknowledge).not.toHaveBeenCalled();
      const calls = api.request.mock.calls.length;
      await host.save();
      expect(api.request.mock.calls.length).toBe(calls);
    },
  );
  it.each(["saved", "different content", "permission lost", "read failed"])(
    "rechecks a create after failed identity readback: %s", async outcome => {
      await host.ngAfterViewInit();
      Object.assign(host, {template: {...template, properties: {Element: {
        "@type": "https://schema.metadatacenter.org/core/TemplateElement", properties: {},
      }}}});
      cee.currentMetadata["Element"] = {"@id": null};
      const snapshot = structuredClone(cee.currentMetadata);
      const acknowledge = vi.fn<CeeSaveSnapshot["acknowledge"]>((stored) => {
        const element = defined(stored["Element"], "stored element");
        cee.currentMetadata["Element"] = element;
        return {...snapshot, Element: element};
      });
      Object.assign(cee, {captureSave: () => ({metadata: snapshot, needsElementIds: true, acknowledge})});
      let checking = false;
      let stored: Record<string, unknown> = {};
      let writes = 0;
      api.request.mockImplementation(async (path, method = "GET", body) => {
        if (method === "PUT") {
          writes++;
          stored = {...structuredClone(jsonObject(body, "written instance")), Element: {"@id": "urn:minted"}};
          return {data: {"@id": created(body)}, etag: '"1"'};
        }
        if (path.endsWith("/report"))
          return {data: {currentUserPermissions: {capabilities: outcome === "permission lost" ? [] : ["updateResource"]}}};
        if (!checking || outcome === "read failed") throw new Error("Read unavailable");
        return {data: {...stored, ...(outcome === "different content" ? {Notes: {"@value": "Other author"}} : {})}, etag: '"1"'};
      });
      host.changed(); await host.save();
      expect(host.error()).toBe(
        "Saved, but verification could not finish. Your current edits remain in the editor. Use Check save status before saving again.",
      );
      expect(host.canCheckSave()).toBe(true);
      expect(host.state.reloadRequired()).toBe(true);
      cee.currentMetadata["Notes"] = {"@value": "Newer input"}; host.changed();
      checking = true; await host.checkSaveStatus();
      expect(writes).toBe(1);
      expect(cee.currentMetadata["Notes"]).toEqual({"@value": "Newer input"});
      expect(host.dirty()).toBe(true);
      expect(host.state.reloadRequired()).toBe(outcome !== "saved");
      expect(host.canCheckSave()).toBe(outcome !== "saved");
      expect(acknowledge).toHaveBeenCalledTimes(outcome === "saved" ? 1 : 0);
      expect(cee.currentMetadata["Element"]).toEqual({"@id": outcome === "saved" ? "urn:minted" : null});
      const calls = api.request.mock.calls.length;
      await host.save();
      expect(writes).toBe(outcome === "saved" ? 2 : 1);
      if (outcome !== "saved") expect(api.request.mock.calls.length).toBe(calls);
    },
  );
  it.each(["saved", "old revision", "different content", "permission lost", "read failed"])(
    "rechecks an acknowledged update after failed identity readback: %s", async outcome => {
      await edit();
      Object.assign(host, {template: {...template, properties: {Element: {
        "@type": "https://schema.metadatacenter.org/core/TemplateElement", properties: {},
      }}}});
      const original = defined(api.request.getMockImplementation(), "server");
      cee.currentMetadata["Element"] = {"@id": null};
      const snapshot = structuredClone(cee.currentMetadata);
      const acknowledge = vi.fn<CeeSaveSnapshot["acknowledge"]>((stored) => {
        const element = defined(stored["Element"], "stored element");
        cee.currentMetadata["Element"] = element;
        return {...snapshot, Element: element};
      });
      Object.assign(cee, {captureSave: () => ({metadata: snapshot, needsElementIds: true, acknowledge})});
      let checking = false;
      let stored: Record<string, unknown> = {};
      let writes = 0;
      api.request.mockImplementation(async (path, method = "GET", body) => {
        if (method === "PUT") {
          writes++;
          stored = {...structuredClone(jsonObject(body, "written instance")), Element: {"@id": "urn:minted"}};
          return {data: {"@id": "instance-id"}, etag: '"saved"'};
        }
        if (path.endsWith("/report")) return outcome === "permission lost"
          ? {data: {currentUserPermissions: {capabilities: []}}} : original(path);
        if (!checking || outcome === "read failed") throw new Error("Read unavailable");
        if (outcome === "old revision") return original(path);
        return {data: {...stored, ...(outcome === "different content" ? {Notes: {"@value": "Other author"}} : {})}, etag: '"saved"'};
      });
      host.changed(); await host.save();
      expect(host.error()).toContain("Saved, but");
      expect(host.canCheckSave()).toBe(true);
      expect(host.state.reloadRequired()).toBe(true);
      expect(acknowledge).not.toHaveBeenCalled();
      const form = cee.templateAndInstanceObject;
      cee.currentMetadata["Notes"] = {"@value": "Newer input"}; host.changed();
      checking = true; await host.checkSaveStatus();
      expect(writes).toBe(1);
      expect(cee.currentMetadata["Notes"]).toEqual({"@value": "Newer input"});
      expect(cee.templateAndInstanceObject).toBe(form);
      expect(host.dirty()).toBe(true);
      expect(host.state.reloadRequired()).toBe(outcome !== "saved");
      expect(host.canCheckSave()).toBe(outcome !== "saved");
      expect(acknowledge).toHaveBeenCalledTimes(outcome === "saved" ? 1 : 0);
      expect(cee.currentMetadata["Element"]).toEqual({"@id": outcome === "saved" ? "urn:minted" : null});
    },
  );
  it("recovers a confirmed update whose successful reply omitted its revision", async () => {
    await edit();
    let stored: Record<string, unknown> = {};
    api.request.mockImplementation(async (path, method = "GET", body) => {
      if (method === "PUT") {
        stored = structuredClone(jsonObject(body, "written instance"));
        return {data: {"@id": "instance-id"}, etag: null};
      }
      return path.endsWith("/report")
        ? {data: {currentUserPermissions: {capabilities: ["updateResource"]}}}
        : {data: stored, etag: '"confirmed"'};
    });
    host.name = "Saved name"; host.changed(); await host.save();
    expect(host.state.reloadRequired()).toBe(true);
    expect(host.canCheckSave()).toBe(true);
    host.name = "Newer name"; host.changed(); await host.checkSaveStatus();
    expect(host.state.reloadRequired()).toBe(false);
    expect(host.canCheckSave()).toBe(false);
    expect(host.name).toBe("Newer name");
    expect(host.dirty()).toBe(true);
  });
  it.each(["", "Imported instance description"])(
    "preserves the loaded description %j across field edits and sparse acknowledgements",
    async (description) => {
      const original = defined(api.request.getMockImplementation(), "server");
      api.request.mockImplementation(async (path, method = "GET") => {
        const reply = await original(path, method);
        if (method === "GET" && path === "/template-instances/instance-id")
          return {...reply, data: {...reply.data, "schema:description": description}};
        return reply;
      });
      await edit();
      cee.currentMetadata["schema:description"] = "";
      for (const value of ["First edit", "Second edit"]) {
        cee.currentMetadata["Notes"] = {"@value": value};
        host.changed();
        await host.save();
        expect(api.request.mock.lastCall?.[2]).toMatchObject({
          "schema:description": description, Notes: {"@value": value},
        });
      }
    },
  );
  it.each([412, 404])(
    "keeps unsaved edits and the read-time validator after %s",
    async (status) => {
      await edit();
      host.name = "Unsaved";
      host.changed();
      api.request.mockRejectedValue(new HttpError(status, "Deleted (404)"));
      await host.save();
      expect(host.error()).toBe(status === 412
        ? "This item changed since you opened it. Your edits have been kept. Reload metadata to open the latest version; you will be asked to discard your edits."
        : "Deleted (404)");
      expect(host.name).toBe("Unsaved");
      expect(host.dirty()).toBe(true);
      const calls = api.request.mock.calls.length;
      await host.save();
      expect(api.request).toHaveBeenCalledTimes(calls);
      expect(api.request.mock.lastCall?.[3]).toBe('"i1"');
    },
  );
  it("blocks updates without a content ETag", async () => {
    await edit();
    Object.assign(host, { etag: null });
    api.request.mockClear();
    await host.save();
    expect(api.request).not.toHaveBeenCalled();
    expect(host.error()).toContain("validator");
  });
  it("does not count spaces around the name as an edit, and saves the trimmed name", async () => {
    await edit();
    const typed = host.name;
    host.name = `  ${typed} `;
    host.changed();
    expect(host.dirty()).toBe(false);
    host.name = ` ${typed} renamed `;
    host.changed();
    expect(host.dirty()).toBe(true);
    api.request.mockResolvedValue({
      data: { "@id": "instance-id" },
      etag: '"i2"',
    });
    await host.save();
    expect(jsonObject(api.request.mock.lastCall?.[2], "submitted instance")["schema:name"]).toBe(`${typed} renamed`);
    expect(host.dirty()).toBe(false);
    host.name = `${typed} renamed`;
    host.changed();
    expect(host.dirty()).toBe(false);
  });
  it("keeps edits made while a save is pending dirty and prevents double submission", async () => {
    await edit();
    const write = deferredCall<Reply>("write");
    api.request.mockImplementation(write.answer);
    const pending = host.save();
    const calls = api.request.mock.calls.length;
    await host.save();
    expect(api.request.mock.calls.length).toBe(calls);
    host.name = "Typed during save";
    host.changed();
    write.resolve({ data: { "@id": "instance-id" }, etag: '"i2"' });
    await pending;
    expect(host.name).toBe("Typed during save");
    expect(host.dirty()).toBe(true);
    expect(host.notice()).toContain("further unsaved");
  });
  for (const mode of ["create", "edit"])
    for (const lostReply of [false, true])
      it.each([false, true])(
        `reflects a generated saved name after ${mode} (lost reply: ${lostReply}, newer name: %s)`,
        async newerName => {
          if (mode === "edit") await edit();
          else await host.ngAfterViewInit();
          let stored: Record<string, unknown> = {};
          const write = deferredCall<Reply>("write");
          const settle = () => lostReply
            ? write.reject(new HttpError(503, "Lost reply"))
            : write.resolve({data: {"@id": stored["@id"]}, etag: '"saved"'});
          api.request.mockImplementation((path, method = "GET", body) => {
            if (method === "PUT" || method === "POST") {
              stored = structuredClone(jsonObject(body, "written instance"));
              return write.answer();
            }
            if (path.endsWith("/report"))
              return Promise.resolve({data: {currentUserPermissions: {capabilities: ["updateResource"]}}});
            return Promise.resolve({data: stored, etag: '"saved"'});
          });
          host.name = "   "; host.changed();
          const saving = host.save();
          if (newerName) { host.name = "Typed while saving"; host.changed(); }
          settle(); await saving;
          if (lostReply) await host.checkSaveStatus();
          expect(String(stored["schema:name"])).not.toBe("");
          expect(host.name).toBe(newerName ? "Typed while saving" : stored["schema:name"]);
          expect(host.dirty()).toBe(newerName);
        },
      );
  it("reports validation issues without preventing incomplete metadata saves", async () => {
    await edit();
    Object.assign(cee.dataQualityReport, {
      isValid: false,
      requiredFieldValueCount: 2,
      nonNullRequiredFieldValueCount: 1,
    });
    host.changed();
    expect(host.missingRequired).toBe(1);
    api.request.mockResolvedValue({
      data: { "@id": "instance-id" },
      etag: '"i2"',
    });
    await host.save();
    expect(host.notice()).toBe("Saved.");
  });
  // CEE reports a pending check as an invalid report that cannot be saved and lists no problem.
  describe("while CEE is still validating", () => {
    const writes = () => api.request.mock.calls.filter(([, method]) => method === "PUT");
    const validating = (pending: boolean, problems: object[] = []) => {
      Object.assign(cee.dataQualityReport, {
        isValid: !pending && !problems.length,
        canSave: !pending && !problems.length,
        pendingValidation: pending,
        problems,
      });
      host.validated();
    };
    beforeEach(async () => {
      await edit();
      validating(true);
      api.request.mockClear();
    });
    it("neither dirties a loaded instance, shows a provisional error nor refuses Save", () => {
      expect(host.dirty()).toBe(false);
      expect(host.validationErrors).toEqual([]);
      // Save looks enabled: it is not marked refused, its help stays away and a click reaches it.
      expect(host.saveRefused).toBe(false);
      expect(host.saveRefusedByErrors).toBe(false);
      expect(host.saveDisabled).toBeFalsy();
      // Validation alone leaves the status as it was.
      expect(host.saveStatus).toBe("Metadata.UnmodifiedStatus");
    });
    it("cancels a waiting save when the user edits the draft before validation settles", async () => {
      await host.save();
      expect(host.saveStatus).toBe("Metadata.Validating");
      host.name = "Half-typed edit";
      host.changed();
      expect(host.saveWaiting()).toBe(false);
      validating(false);
      await Promise.resolve();
      expect(writes()).toHaveLength(0);
    });
    it("holds a requested save until validation finishes, then saves once", async () => {
      await host.save();
      expect(host.saveStatus).toBe("Metadata.Validating");
      // A second request while the first waits adds no save.
      await host.save();
      // Neither does a report that is still pending.
      validating(true);
      host.changed();
      expect(writes()).toHaveLength(0);
      expect(host.saveStatus).toBe("Metadata.Validating");
      validating(false);
      await vi.waitFor(() => expect(host.notice()).toBe("Saved."));
      expect(writes()).toHaveLength(1);
      expect(host.saveStatus).toBe("Metadata.SavedStatus");
      // The save has run, so a later report starts none.
      validating(false);
      await Promise.resolve();
      expect(writes()).toHaveLength(1);
      expect(host.dirty()).toBe(false);
      expect(host.validationErrors).toEqual([]);
    });
    it("ends refused by the errors validation finds, with the errors listed", async () => {
      await host.save();
      validating(false, [
        { path: ["Email"], field: "Email", code: "valueType", message: "The answer must be a string." },
      ]);
      await Promise.resolve();
      expect(writes()).toHaveLength(0);
      expect(host.validationErrors).toHaveLength(1);
      expect(host.saveRefusedByErrors).toBe(true);
      expect(host.saveDescription).toBe("metadata-save-help metadata-errors-summary");
      expect(host.saveStatus).toBe("Metadata.UnmodifiedStatus");
    });
    // CEE's own verdict decides, whatever Workspace makes of the problems it lists: an older CEE,
    // or a code the local policy calls a warning, can refuse a save Workspace would allow.
    const report = (canSave: boolean, problems: object[]) => {
      host.name = "Changed record";
      host.changed();
      Object.assign(cee.dataQualityReport, {
        // A report that lists nothing is valid as far as Workspace can tell, so its own summary
        // adds no error, and only CEE's verdict holds Save back.
        isValid: !problems.length,
        canSave,
        pendingValidation: false,
        problems,
      });
      host.validated();
    };
    const warning = { path: ["Title"], field: "Title", code: "required", blocksSave: false, message: "A value is required." };
    const error = { path: ["Email"], field: "Email", code: "valueType", blocksSave: true, message: "The answer must be a string." };
    for (const [listing, problems] of [["nothing", []], ["only a warning", [warning]]] as const)
      it(`follows CEE's refusal to save when its report lists ${listing}`, async () => {
        report(false, [...problems]);
        expect(host.validationErrors).toEqual([]);
        expect(host.saveRefused).toBe(true);
        expect(host.saveDisabled).toBe(true);
        await host.save();
        expect(writes()).toHaveLength(0);
      });
    it("does not synthesize a blocking error when canSave is true and isValid is false with no problems", async () => {
      host.name = "Changed record";
      host.changed();
      Object.assign(cee.dataQualityReport, {
        isValid: false,
        canSave: true,
        pendingValidation: false,
        problems: [],
      });
      host.validated();
      expect(host.validationErrors).toEqual([]);
      expect(host.saveRefused).toBe(false);
      expect(host.saveDisabled).toBeFalsy();
    });
    it("refuses a save CEE allows when its report lists an error", async () => {
      report(true, [error]);
      expect(host.validationErrors).toHaveLength(1);
      expect(host.saveRefused).toBe(true);
      await host.save();
      expect(writes()).toHaveLength(0);
    });
    it("drops a waiting save when the editor is destroyed", async () => {
      await host.save();
      host.ngOnDestroy();
      expect(host.saveWaiting()).toBe(false);
      validating(false);
      await Promise.resolve();
      expect(writes()).toHaveLength(0);
    });
    it("drops a waiting save when the instance is loaded again", async () => {
      await host.save();
      await host.reload();
      expect(host.saveStatus).toBe("Metadata.UnmodifiedStatus");
      api.request.mockClear();
      validating(false);
      await Promise.resolve();
      expect(writes()).toHaveLength(0);
    });
  });
  it("blocks structural defects but permits warnings once they are corrected", async () => {
    await edit();
    Object.assign(cee.dataQualityReport, {
      isValid: false,
      problems: [
        {
          path: ["Title"],
          field: "Title",
          code: "required",
          message: "A value is required.",
        },
        {
          path: ["Email"],
          field: "Email",
          code: "valueType",
          message: "The answer must be a string.",
          displayMessage: "Enter a text value.",
        },
      ],
    });
    host.changed();
    expect(host.validationWarnings).toHaveLength(1);
    expect(host.validationErrors).toHaveLength(1);
    const firstError = defined(host.validationErrors[0], "first validation error");
    expect(firstError.message).toBe("Enter a text value.");
    // CEE's explanation takes the page's language; its diagnostic is English.
    expect(firstError.messageLanguage).toBeNull();
    expect(firstError.diagnostic).toBe("The answer must be a string.");
    // Each listed problem leads to its field.
    const reveal = vi.fn().mockResolvedValue(true);
    Object.defineProperty(cee, "reveal", { value: reveal, configurable: true });
    await host.reveal(firstError);
    // The fields an older report leaves out arrive with their empty values.
    expect(reveal).toHaveBeenCalledWith({
      ...cee.dataQualityReport.problems[1],
      occurrences: [],
      inputType: null,
      severity: "error",
    });
    expect(host.revealNotice()).toBe("");
    reveal.mockResolvedValueOnce(false);
    await host.reveal(firstError);
    expect(host.revealNotice()).toBe("This field is not shown in the form.");
    api.request.mockClear();
    await host.save();
    expect(api.request).not.toHaveBeenCalled();
    cee.dataQualityReport.problems.pop();
    host.changed();
    expect(host.validationErrors).toHaveLength(0);
    api.request.mockResolvedValue({
      data: { "@id": "instance-id" },
      etag: '"i2"',
    });
    await host.save();
    expect(host.notice()).toBe("Saved.");
  });
  it("guards dirty navigation and unload, but allows clean navigation", async () => {
    await edit();
    expect(await host.mayLeave()).toBe(true);
    host.name = "Unsaved";
    host.changed();
    vi.spyOn(TestBed.inject(Confirmation), "confirm").mockResolvedValue(false);
    expect(await host.mayLeave()).toBe(false);
    const event = new Event("beforeunload", { cancelable: true });
    host.beforeUnload(event);
    expect(event.defaultPrevented).toBe(true);
    vi.mocked(TestBed.inject(Confirmation).confirm).mockResolvedValue(true);
    expect(await host.mayLeave()).toBe(true);
    host.saving.set(true);
    expect(await host.mayLeave()).toBe(false);
  });
  it("does not configure a destroyed host after asynchronous loading", async () => {
    host.ngOnDestroy();
    await host.ngAfterViewInit();
    expect(cee.config).toBeUndefined();
  });
  it("compares object key order independently while preserving array order", () => {
    expect(metadataKey({ a: 1, b: 2 })).toBe(metadataKey({ b: 2, a: 1 }));
    expect(metadataKey([1, 2])).not.toBe(metadataKey([2, 1]));
  });
  it("pins trustTemplateRichText to false even when served config enables it", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(
        new Response(JSON.stringify({ trustTemplateRichText: true, showDownloadMenu: false })),
      ),
    );
    await edit();
    expect(cee.config?.trustTemplateRichText).toBe(false);
  });
  it("reloads when direct instance route parameters change on the reused editor", async () => {
    const paramMap$ = new Subject<ReturnType<typeof convertToParamMap>>();
    const queryParamMap$ = new Subject<ReturnType<typeof convertToParamMap>>();
    const reactiveRoute = {
      snapshot: {
        paramMap: convertToParamMap({ mode: "edit", id: "instance-a" }),
        queryParamMap: convertToParamMap({ folderId: "folder", returnTo: "/dashboard" }),
      },
      paramMap: paramMap$.asObservable(),
      queryParamMap: queryParamMap$.asObservable(),
    };
    api.request.mockImplementation(async (path, method = "GET", body) => {
      if (method !== "GET") {
        return {
          data: { "@id": (isJsonObject(body) ? body["@id"] : undefined) ?? "instance-b" },
          etag: '"next"',
        };
      }
      if (path === "/templates/template-id") return { data: template, etag: '"t1"' };
      if (path === "/template-instances/instance-a")
        return {
          data: { "@id": "instance-a", "schema:isBasedOn": "template-id", "schema:name": "Instance A" },
          etag: '"ea1"',
        };
      if (path === "/template-instances/instance-b")
        return {
          data: { "@id": "instance-b", "schema:isBasedOn": "template-id", "schema:name": "Instance B" },
          etag: '"eb1"',
        };
      return {
        data: { currentUserPermissions: { capabilities: ["updateResource", "createInFolder"] } },
        etag: '"g1"',
      };
    });
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      providers: [
        provideWorkspaceTranslations("en"),
        ...providers.filter((p) => !("provide" in p && p.provide === ActivatedRoute)),
        { provide: ActivatedRoute, useValue: reactiveRoute },
      ],
    });
    host = TestBed.runInInjectionContext(() => new MetadataEditor());
    host.editorHost = new ElementRef(document.createElement("div"));
    await host.ngAfterViewInit();
    expect(host.name).toBe("Instance A");
    reactiveRoute.snapshot.paramMap = convertToParamMap({ mode: "edit", id: "instance-b" });
    paramMap$.next(reactiveRoute.snapshot.paramMap);
    await vi.waitFor(() => expect(host.name).toBe("Instance B"));
    host.name = "Updated B";
    host.changed();
    await host.save();
    const put = api.request.mock.calls.find(([, method]) => method === "PUT");
    expect(put?.[0]).toBe("/template-instances/instance-b");
    expect(put?.[3]).toBe('"eb1"');
  });
  it("preserves stamped pav:createdOn and pav:createdBy on subsequent updates in the same session", async () => {
    await host.ngAfterViewInit();
    api.request.mockReset();
    api.request.mockImplementation(async (_path, _method, body) => ({
      data: {
        "@id": created(body),
        "pav:createdOn": "2026-12-07T00:00:00Z",
        "pav:createdBy": "https://metadatacenter.org/users/owner",
      },
      etag: '"c1"',
    }));
    await host.save();
    host.name = "Second save";
    host.changed();
    await host.save();
    const secondPut = api.request.mock.calls.filter(([, method]) => method === "PUT")[1];
    const body = jsonObject(secondPut?.[2], "second save body");
    expect(body["pav:createdOn"]).toBe("2026-12-07T00:00:00Z");
    expect(body["pav:createdBy"]).toBe("https://metadatacenter.org/users/owner");
  });
  it("tracks draft-only incomplete values as dirty across validationChange and leave checks", async () => {
    await host.ngAfterViewInit();
    expect(host.dirty()).toBe(false);
    Object.assign(cee, {
      dataQualityReport: {
        isValid: false,
        canSave: false,
        requiredFieldValueCount: 0,
        nonNullRequiredFieldValueCount: 0,
        problems: [
          {
            code: "incompleteValue",
            path: ["Date"],
            occurrences: [],
            field: "Date",
            inputType: "temporal",
            message: "Incomplete date",
          },
        ],
      },
    });
    cee.dispatchEvent(new CustomEvent("validationChange"));
    expect(host.dirty()).toBe(true);
    const confirmSpy = vi
      .spyOn(TestBed.inject(Confirmation), "confirm")
      .mockResolvedValueOnce(false);
    expect(await host.mayLeave()).toBe(false);
    expect(confirmSpy).toHaveBeenCalledOnce();
    Object.assign(cee, {
      dataQualityReport: {
        isValid: true,
        canSave: true,
        requiredFieldValueCount: 0,
        nonNullRequiredFieldValueCount: 0,
        problems: [],
      },
    });
    cee.dispatchEvent(new CustomEvent("validationChange"));
    expect(host.dirty()).toBe(false);
  });
  it("does not mark an untouched form dirty on normalization metadataChange events", async () => {
    await host.ngAfterViewInit();
    expect(host.dirty()).toBe(false);
    cee.currentMetadata["Normalized"] = { "@value": "2026-01-01" };
    cee.dispatchEvent(
      new CustomEvent("metadataChange", { detail: { origin: "normalization" } }),
    );
    expect(host.dirty()).toBe(false);
    cee.currentMetadata["Normalized"] = { "@value": "2026-01-02" };
    cee.dispatchEvent(
      new CustomEvent("metadataChange", { detail: { origin: "user" } }),
    );
    expect(host.dirty()).toBe(true);
  });
  it("resets stale state when a reload fails", async () => {
    await edit();
    cee.currentMetadata["Notes"] = { "@value": "Unsaved edit" };
    host.changed();
    expect(host.dirty()).toBe(true);
    expect(host.writable()).toBe(true);
    vi.spyOn(TestBed.inject(Confirmation), "confirm").mockResolvedValueOnce(true);
    api.request.mockRejectedValueOnce(new HttpError(500, "Server offline"));
    await host.reload();
    expect(host.state.loadFailed()).toBe(true);
    expect(host.dirty()).toBe(false);
    expect(host.writable()).toBe(false);
    expect(host.state.reloadRequired()).toBe(false);
    expect(host.quality()).toBeNull();
    expect(host.notice()).toBe("");
  });
  it("offers access recheck and sign-in on create 403, not on create 409", async () => {
    await host.ngAfterViewInit();
    api.request.mockRejectedValueOnce(new HttpError(409, "Conflict"));
    await host.save();
    expect(host.canSignInAgain).toBe(false);
    expect(host.canRecheckAccess()).toBe(false);

    await host.reload();
    api.request.mockRejectedValueOnce(new HttpError(403, "Forbidden"));
    await host.save();
    expect(host.createAccessRefused()).toBe(true);
    expect(host.canRecheckAccess()).toBe(true);
    expect(host.canSignInAgain).toBe(true);

    api.request.mockResolvedValueOnce({
      data: { currentUserPermissions: { capabilities: ["createInFolder"] } },
      etag: '"f1"',
    });
    await host.checkSaveStatus();
    expect(host.createAccessRefused()).toBe(false);
    expect(host.canRecheckAccess()).toBe(false);
    expect(host.state.reloadRequired()).toBe(false);
  });
  it("sets DeletedStatus when an update fails with 412 deleted", async () => {
    await edit();
    api.request.mockRejectedValueOnce(
      new HttpError(412, "Deleted", undefined, undefined, true),
    );
    await host.save();
    expect(host.deleted()).toBe(true);
    expect(host.saveStatus).toBe("Metadata.DeletedStatus");
  });
  it.each([
    ["an author", ["updateResource"], false],
    ["a reader", [], true],
  ])("offers %s the Download menu the configuration asks for", async (_who, capabilities, readOnlyMode) => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response(JSON.stringify({ showDownloadMenu: true }))),
    );
    const original = defined(api.request.getMockImplementation(), "server");
    api.request.mockImplementation(async (path, ...rest) =>
      path.endsWith("/report")
        ? { data: { currentUserPermissions: { capabilities } }, etag: '"g1"' }
        : original(path, ...rest),
    );
    await edit();
    expect(cee.config).toMatchObject({ showDownloadMenu: true, readOnlyMode });
  });
  it("confirms before downloading an instance while dirty, and allows template downloads without asking", async () => {
    await edit();
    const confirmSpy = vi.spyOn(TestBed.inject(Confirmation), "confirm");
    const instanceButton = document.createElement("button");
    instanceButton.setAttribute("data-download", "instance");
    const templateButton = document.createElement("button");
    templateButton.setAttribute("data-download", "templateSource");
    let instanceDownloads = 0;
    let templateDownloads = 0;
    instanceButton.addEventListener("click", () => instanceDownloads++);
    templateButton.addEventListener("click", () => templateDownloads++);
    cee.append(instanceButton, templateButton);

    // Clean form: downloads immediately without confirmation.
    instanceButton.click();
    expect(instanceDownloads).toBe(1);
    expect(confirmSpy).not.toHaveBeenCalled();

    // Dirty form: cancelling blocks instance download, template download proceeds unprompted.
    host.name = "Edited Name";
    host.changed();
    expect(host.dirty()).toBe(true);

    templateButton.click();
    expect(templateDownloads).toBe(1);
    expect(confirmSpy).not.toHaveBeenCalled();

    confirmSpy.mockResolvedValueOnce(false);
    instanceButton.click();
    await Promise.resolve();
    expect(confirmSpy).toHaveBeenCalledWith(
      "You have unsaved metadata changes. Download without saving first?",
    );
    expect(instanceDownloads).toBe(1);

    // Confirming replays the click and lets the instance download proceed.
    confirmSpy.mockResolvedValueOnce(true);
    instanceButton.click();
    await Promise.resolve();
    await Promise.resolve();
    expect(instanceDownloads).toBe(2);
  });
  it("syncs host instanceName to CEE and dismisses an open CEE download menu before confirming", async () => {
    await edit();
    const typedCee = cee as unknown as { instanceName?: string | null };
    expect(typedCee.instanceName).toBe("Saved metadata");

    host.name = "  Updated Host Name  ";
    host.changed();
    expect(typedCee.instanceName).toBe("Updated Host Name");

    const backdrop = document.createElement("div");
    backdrop.className = "cdk-overlay-backdrop cdk-overlay-backdrop-showing";
    let backdropClicked = 0;
    backdrop.addEventListener("click", () => {
      backdropClicked++;
      backdrop.remove();
    });
    const instanceButton = document.createElement("button");
    instanceButton.setAttribute("data-download", "instance");
    cee.append(backdrop, instanceButton);

    const confirmSpy = vi.spyOn(TestBed.inject(Confirmation), "confirm");
    confirmSpy.mockResolvedValueOnce(false);
    instanceButton.click();
    await Promise.resolve();
    expect(backdropClicked).toBe(1);
    expect(confirmSpy).toHaveBeenCalledOnce();
  });
  it("automatically rechecks access on window focus after a 401 save refusal without losing edits", async () => {
    await edit();
    host.name = "Unsaved title";
    host.changed();
    api.request.mockRejectedValueOnce(new HttpError(401, "Session expired"));
    await host.save();
    expect(host.canRecheckAccess()).toBe(true);
    expect(host.dirty()).toBe(true);

    // Returning to the tab triggers automatic access recheck (throttled against bursts).
    const beforeCalls = api.request.mock.calls.length;
    host.onTabReturn();
    host.onTabReturn();
    await vi.waitFor(() => expect(host.canRecheckAccess()).toBe(false));
    expect(api.request.mock.calls.length).toBeGreaterThan(beforeCalls);
    expect(host.name).toBe("Unsaved title");
    expect(host.dirty()).toBe(true);
    expect(host.error()).toBe("");
  });
  it.each([
    "https://evil.example/dashboard",
    "//evil.example/dashboard",
    `//${location.host}/dashboard`,
    `${location.protocol}//user:pass@${location.host}/dashboard`,
    "/\\evil.example/dashboard",
    "/instances/create/id",
    "javascript:alert(1)",
    "/instances/dashboard",
    "http://[",
    "",
  ])("rejects unsafe or looping return destination %s", (value) => {
    expect(workspaceReturn(value, "folder")).toBe("/dashboard?folderId=folder");
  });
  it("accepts return destinations matching the configured workspaceFrontend origin", () => {
    expect(
      workspaceReturn(
        "https://workspace.example/dashboard?search=Study",
        "folder",
        "https://workspace.example",
      ),
    ).toBe("/dashboard?search=Study");
    expect(
      workspaceReturn(
        "http://workspace.example/dashboard?search=Study",
        "folder",
        "https://workspace.example",
      ),
    ).toBe("/dashboard?folderId=folder");
  });
  it("accepts encoded and old raw identifier route segments", () => {
    const segments = [
      "instances",
      "edit",
      "https:",
      "",
      "repo.example",
      "instances",
      "id",
    ].map((s) => new UrlSegment(s, {}));
    expect(
      metadataRoute(segments, new UrlSegmentGroup([], {}), {})?.posParams?.["id"]?.path,
    ).toBe("https://repo.example/instances/id");
    expect(
      metadataRoute([new UrlSegment("groups", {})], new UrlSegmentGroup([], {}), {}),
    ).toBeNull();
  });
});

describe("metadata field labels", () => {
  it("resolves display labels through repeated elements instead of showing internal keys", () => {
    const schema = {
      _ui: { propertyLabels: { samples: "Study samples" } },
      properties: {
        samples: {
          type: "array",
          items: {
            "schema:name": "Sample",
            properties: {
              amount: {
                "schema:name": "Amount",
                "skos:prefLabel": "Sample weight",
              },
              count: { "schema:name": "Cell count" },
            },
          },
        },
      },
    };
    expect(labelText(schema, ["samples", "0", "amount"])).toBe(
      "Study samples · #1 · Sample weight",
    );
    expect(labelText(schema, ["samples", "count"])).toBe(
      "Study samples · Cell count",
    );
    expect(labelText(schema, ["unknown"])).toBe("unknown");
    expect(
      labelText(
        { properties: { "2026": { "schema:name": "Annual count" } } },
        ["2026"],
      ),
    ).toBe("Annual count");
  });
  it("numbers the entry of each repeated element or field a problem is in", () => {
    const schema = {
      properties: {
        samples: {
          type: "array",
          items: {
            "schema:name": "Sample",
            properties: {
              tags: {
                type: "array",
                items: {
                  "schema:name": "Tag",
                  _ui: { inputType: "textfield" },
                },
              },
              picks: {
                type: "array",
                items: {
                  "schema:name": "Picks",
                  _ui: { inputType: "checkbox" },
                },
              },
            },
          },
        },
      },
    };
    expect(labelText(schema, ["samples", "tags"], [1, 2])).toBe(
      "Sample 2 · Tag 3",
    );
    // A list of entries is named as a whole, so only the element is numbered.
    expect(labelText(schema, ["samples", "tags"], [1])).toBe(
      "Sample 2 · Tag",
    );
    // A checkbox group shows every selection at once and has no entries to number.
    expect(labelText(schema, ["samples", "picks"], [0])).toBe(
      "Sample 1 · Picks",
    );
    // A requirement any entry satisfies names no entry.
    expect(labelText(schema, ["samples", "tags"], [])).toBe(
      "Sample · Tag",
    );
  });
  it("passes over a parent label that only repeats the key or the field's own name", () => {
    const schema = {
      _ui: {
        propertyLabels: {
          parent_sample_id: "parent_sample_id",
          contributors_path: "contributors_path",
        },
      },
      properties: {
        parent_sample_id: {
          "schema:name": "parent_sample_id",
          "skos:prefLabel": "Parent sample ID",
        },
        contributors_path: { "schema:name": "contributors_path" },
      },
    };
    expect(labelText(schema, ["parent_sample_id"])).toBe(
      "Parent sample ID",
    );
    // With nothing more legible, the form shows the name, and so does the warning.
    expect(labelText(schema, ["contributors_path"])).toBe(
      "contributors_path",
    );
  });
  it("gives each label the language of the nearest template or element that declares one", () => {
    const element = "https://schema.metadatacenter.org/core/TemplateElement";
    const field = "https://schema.metadatacenter.org/core/TemplateField";
    const schema = {
      "@context": { "@language": "hu_HU" },
      properties: {
        minta: {
          "@type": element,
          "schema:name": "Minta",
          properties: {
            tomeg: { "@type": field, "schema:name": "Tömeg", "@context": { "@language": "en" } },
          },
        },
        sample: {
          "@type": element,
          "@context": { "@language": "en" },
          "schema:name": "Sample",
          properties: { weight: { "@type": field, "schema:name": "Weight" } },
        },
      },
    };
    // A field's own language is its values', so its label keeps the element's.
    expect(metadataFieldLabelParts(schema, ["minta", "tomeg"])).toEqual([
      { text: "Minta", lang: "hu-HU" },
      { text: " · ", lang: null },
      { text: "Tömeg", lang: "hu-HU" },
    ]);
    expect(metadataFieldLabelParts(schema, ["sample", "weight"])).toEqual([
      { text: "Sample", lang: "en" },
      { text: " · ", lang: null },
      { text: "Weight", lang: "en" },
    ]);
    // A key the template does not define is not its text, and a template that declares no
    // language, or one that is not a language tag, leaves its labels in the page's.
    expect(metadataFieldLabelParts(schema, ["other"])).toEqual([{ text: "other", lang: null }]);
    expect(
      metadataFieldLabelParts({ properties: { name: { "schema:name": "Name" } } }, ["name"]),
    ).toEqual([{ text: "Name", lang: null }]);
    expect(
      metadataFieldLabelParts(
        { "@context": { "@language": "not a tag" }, properties: { name: { "schema:name": "Name" } } },
        ["name"],
      ),
    ).toEqual([{ text: "Name", lang: null }]);
  });
  it("finds a field the template hides, or one inside a hidden element", () => {
    const schema = {
      properties: {
        source: { "schema:name": "Sample source", _ui: { inputType: "textfield", hidden: true } },
        title: { "schema:name": "Title", _ui: { inputType: "textfield" } },
        // A repeated field states its display in its items.
        tags: { type: "array", items: { "schema:name": "Tag", _ui: { hidden: true } } },
        sample: {
          _ui: { hidden: true },
          properties: { weight: { "schema:name": "Weight", _ui: {} } },
        },
        study: {
          properties: { weight: { "schema:name": "Weight", _ui: { hidden: false } } },
        },
      },
    };
    expect(metadataFieldHidden(schema, ["source"])).toBe(true);
    expect(metadataFieldHidden(schema, ["tags"])).toBe(true);
    expect(metadataFieldHidden(schema, ["sample", "weight"])).toBe(true);
    expect(metadataFieldHidden(schema, ["title"])).toBe(false);
    expect(metadataFieldHidden(schema, ["study", "weight"])).toBe(false);
    // A key the template does not define hides nothing.
    expect(metadataFieldHidden(schema, ["other"])).toBe(false);
  });
});

describe("metadata warning messages", () => {
  const template = {
    properties: {
      samples: {
        type: "array",
        minItems: 2,
        items: { properties: { amount: { "schema:name": "Amount" } } },
      },
    },
  };
  const t = (key: string, params?: Record<string, unknown>) =>
    `${key}${params ? " " + JSON.stringify(params) : ""}`;
  const problem = (code: string, value: unknown, path = ["samples"]) => ({
    code,
    path,
    occurrences: [],
    field: defined(path[path.length - 1], "field name"),
    inputType: null,
    message: "CEE's English diagnostic",
    value,
  });

  it("states the warnings it presents through the translation files, in the page's language", () => {
    expect(metadataWarningMessage(template, problem("required", null), t)).toEqual({
      text: "Metadata.ProblemRequired",
      lang: null,
    });
    expect(metadataWarningMessage(template, problem("minItems", 1), t)).toEqual({
      text: 'Metadata.ProblemMinItems {"count":1,"min":2}',
      lang: null,
    });
  });

  it("keeps CEE's text for a problem it has no wording for, marked as English", () => {
    expect(
      metadataWarningMessage(template, problem("minItems", 1, ["unknown"]), t),
    ).toEqual({ text: "CEE's English diagnostic", lang: "en" });
    expect(metadataWarningMessage(template, problem("pattern", "x"), t)).toEqual({
      text: "CEE's English diagnostic",
      lang: "en",
    });
  });

  it("shows CEE's explanation in the page's language", () => {
    expect(
      metadataWarningMessage(
        template,
        { ...problem("required", null), displayMessage: "Az érték megadása kötelező." },
        t,
      ),
    ).toEqual({ text: "Az érték megadása kötelező.", lang: null });
  });
});
