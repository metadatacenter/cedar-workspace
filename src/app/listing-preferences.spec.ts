import type {} from "./settings";
import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from "vitest";
import { TestBed } from "@angular/core/testing";
import { Router, provideRouter } from "@angular/router";
import { Backend } from "./backend.service";
import { Workspace } from "./workspace";
import {
  ListingPreferences,
  SavedListing,
  defaultPreferences,
  listingSort,
  preferenceQuery,
  preferencesFromParams,
  sortPreferences,
  storedPreferences,
} from "./listing-preferences";
import type { Resource } from "./resource";
import { defined } from "../testing/defined";
import { deferredCall } from "../testing/deferred";
/** A request to the server. A save's answer carries nothing the page reads. */
type Request = (path: string, method?: string, body?: unknown) => Promise<unknown>;

const chosen: ListingPreferences = {
  resourceTypes: ["folder", "template"],
  modified: "custom",
  modifiedAfter: "2026-01-31",
  modifiedBefore: "2026-10-23",
  filters: { term_source: "LOINC", owned_by: "me", answer: "Female|Male", answer_match: "any" },
  version: "latest",
  sortBy: "lastUpdatedOnTS",
  sortDirection: "desc",
  foldersFirst: true,
  viewMode: "list",
};

describe("Listing preferences", () => {
  it("read back from the address they name, and a default other than the sort goes unnamed", () => {
    const query = preferenceQuery(chosen);
    expect(query).toEqual({
      resource_types: "folder,template",
      modified: "custom",
      after: "2026-01-31",
      before: "2026-10-23",
      version: "latest",
      sort: "-lastUpdatedOnTS",
      folders: "first",
      view: "list",
      term_source: "LOINC",
      owned_by: "me",
      answer: "Female|Male",
      answer_match: "any",
    });
    // The order the filters were set in is the order of their chips.
    expect(Object.keys(query).slice(-4)).toEqual(Object.keys(chosen.filters));
    expect(Object.keys(preferencesFromParams(new URLSearchParams(query), false).filters)).toEqual(Object.keys(chosen.filters));
    expect(preferencesFromParams(new URLSearchParams(query), false)).toEqual(chosen);
    expect(preferenceQuery(defaultPreferences())).toEqual({ sort: "name" });
    expect(preferencesFromParams(new URLSearchParams(), true)).toEqual(defaultPreferences());
  });
  it("keep the bounds of a custom range only", () => {
    const params = new URLSearchParams({ modified: "week", after: "2026-01-01", sort: "-size" });
    expect(preferencesFromParams(params, true)).toMatchObject({
      modified: "week",
      modifiedAfter: null,
      sortBy: "name",
      sortDirection: "asc",
    });
  });
  it("read a stored value this release does not know as its default, and nothing else", () => {
    expect(
      storedPreferences({
        resourceTypes: ["dataset", "field"],
        modified: "quarter",
        modifiedAfter: "2026-01-01",
        version: "newest",
        sortBy: "createdOnTS",
        sortDirection: "sideways",
        foldersFirst: "yes",
        viewMode: "list",
        filters: { rule_kind: "value-set,branch", publication_status: "retired", within: "folders/1", later: "x", q_fields: 7 },
      }),
    ).toEqual({
      ...defaultPreferences(),
      resourceTypes: ["field"],
      filters: { rule_kind: "branch" },
      sortBy: "createdOnTS",
      viewMode: "list",
    });
    expect(storedPreferences({ ...chosen, modifiedBefore: "2026-02-30" })).toEqual({
      ...chosen,
      modifiedBefore: null,
    });
    expect(storedPreferences(null)).toBeUndefined();
    expect(storedPreferences([])).toBeUndefined();
  });
});

describe("Saved listing", () => {
  let api: {
    profile: { homeFolderId: string; uiPreferences?: { workspace?: unknown } };
    userPath: string;
    request: Mock<Request>;
  };
  beforeEach(() => {
    api = { profile: { homeFolderId: "home" }, userPath: "/users/me", request: vi.fn<Request>() };
    TestBed.configureTestingModule({ providers: [{ provide: Backend, useValue: api }] });
  });
  it("writes one choice at a time, and only the latest of those made meanwhile", async () => {
    const firstWrite = deferredCall<void>("first write");
    api.request.mockImplementationOnce(firstWrite.answer);
    api.request.mockResolvedValue({ data: {} });
    const saved = TestBed.inject(SavedListing);
    saved.save({ ...defaultPreferences(), viewMode: "list" });
    saved.save({ ...defaultPreferences(), foldersFirst: true });
    saved.save({ ...defaultPreferences(), version: "latest" });
    expect(api.request).toHaveBeenCalledTimes(1);
    expect(saved.current()).toEqual({ ...defaultPreferences(), version: "latest" });
    firstWrite.resolve();
    await vi.waitFor(() => expect(api.request).toHaveBeenCalledTimes(2));
    expect(api.request.mock.calls.map((call) => call[2])).toEqual([
      { "uiPreferences.workspace": { ...defaultPreferences(), viewMode: "list" } },
      { "uiPreferences.workspace": { ...defaultPreferences(), version: "latest" } },
    ]);
    expect(defined(api.request.mock.calls[1], "second request").slice(0, 2)).toEqual(["/users/me", "PATCH"]);
  });
  it("writes nothing for a choice the profile already holds", () => {
    api.profile.uiPreferences = { workspace: chosen };
    TestBed.inject(SavedListing).save({ ...chosen });
    expect(api.request).not.toHaveBeenCalled();
  });
  it("keeps a choice for the visit when the profile refuses it", async () => {
    api.request.mockRejectedValue(new Error("refused"));
    const saved = TestBed.inject(SavedListing);
    saved.save(chosen);
    await vi.waitFor(() => expect(api.request).toHaveBeenCalledTimes(1));
    expect(saved.current()).toEqual(chosen);
  });
  it("writes a later choice once an earlier write has finished", async () => {
    api.request.mockResolvedValue({ data: {} });
    const saved = TestBed.inject(SavedListing);
    saved.save({ ...defaultPreferences(), viewMode: "list" });
    await vi.waitFor(() => expect(api.request).toHaveBeenCalledTimes(1));
    await Promise.resolve();
    saved.save({ ...defaultPreferences(), foldersFirst: true });
    await vi.waitFor(() => expect(api.request).toHaveBeenCalledTimes(2));
  });
});

describe("Listing sort and stored values", () => {
  it("reads a sort only as a known field with an optional leading minus", () => {
    expect(sortPreferences("-createdOnTS")).toEqual({ sortBy: "createdOnTS", sortDirection: "desc" });
    expect(sortPreferences("name")).toEqual({ sortBy: "name", sortDirection: "asc" });
    expect(sortPreferences("createdOn-TS")).toEqual({ sortBy: "name", sortDirection: "asc" });
    expect(sortPreferences(null)).toEqual({ sortBy: "name", sortDirection: "asc" });
  });
  it("spells a sort as the listing endpoints read it", () => {
    expect(listingSort("-lastUpdatedOnTS")).toBe("-lastUpdatedOnTS");
    expect(listingSort("lastUpdatedOnTS")).toBe("lastUpdatedOnTS");
    expect(listingSort("unknown")).toBe("name");
  });
  it("names range bounds only for a custom range", () => {
    const query = preferenceQuery({
      ...defaultPreferences(),
      modified: "week",
      modifiedAfter: "2026-01-01",
      modifiedBefore: "2026-01-31",
    });
    expect(query).toEqual({ sort: "name", modified: "week" });
  });
  it("keeps stored bounds only when they are dates of a custom range", () => {
    expect(
      storedPreferences({ modified: "custom", modifiedAfter: 20260101, modifiedBefore: "2026-02-30" }),
    ).toMatchObject({ modified: "custom", modifiedAfter: null, modifiedBefore: null });
    expect(
      storedPreferences({ modified: "week", modifiedAfter: "2026-01-01", modifiedBefore: "2026-01-31" }),
    ).toMatchObject({ modified: "week", modifiedAfter: null, modifiedBefore: null });
  });
  it("reads an unknown stored sort as the name", () => {
    expect(storedPreferences({ sortBy: "size" })?.sortBy).toBe("name");
  });
});

describe("Workspace listing preferences", () => {
  const folder: Resource = {
    "@id": "home",
    resourceType: "folder",
    "schema:name": "My workspace",
    currentUserPermissions: { capabilities: ["readResource", "createInFolder"] },
  };
  const template: Resource = {
    "@id": "template-id",
    resourceType: "template",
    "schema:name": "A template",
    currentUserPermissions: { capabilities: ["readResource"] },
  };
  let api: {
    init: ReturnType<typeof vi.fn>;
    request: ReturnType<typeof vi.fn>;
    report: ReturnType<typeof vi.fn>;
    profile: { homeFolderId: string; uiPreferences?: { workspace?: unknown } };
    userPath: string;
    config: Record<string, string>;
  };
  beforeEach(() => {
    api = {
      init: vi.fn().mockResolvedValue(true),
      request: vi.fn(async (path: string) => ({
        data:
          path.includes("/contents") || path.includes("/search")
            ? { resources: [template], totalCount: 1, pathInfo: [folder] }
            : folder,
      })),
      report: vi.fn().mockResolvedValue({ data: template }),
      profile: { homeFolderId: "home" },
      userPath: "/users/me",
      config: {
        templateDesignerFrontend: "https://designer.example",
        workspaceFrontend: "https://workspace.example",
        openViewBase: "https://openview.example",
      },
    };
    TestBed.configureTestingModule({
      imports: [Workspace],
      providers: [provideRouter([]), { provide: Backend, useValue: api }],
    });
  });
  afterEach(() => TestBed.resetTestingModule());
  async function open(url = "/") {
    await TestBed.inject(Router).navigateByUrl(url);
    const fixture = TestBed.createComponent(Workspace);
    fixture.detectChanges();
    await vi.waitFor(() => expect(fixture.componentInstance.currentFolder()).toBeDefined());
    return fixture.componentInstance;
  }
  const listings = () =>
    api.request.mock.calls
      .map((call) => String(call[0]))
      .filter((path) => path.includes("/contents") || (path.includes("/search?") && path.includes("offset=")));

  it("opens an address that names no preference with the saved ones", async () => {
    api.profile.uiPreferences = { workspace: chosen };
    const host = await open("/?folderId=home");
    const url = new URL(TestBed.inject(Router).url, "https://workspace.example");
    expect(Object.fromEntries(url.searchParams)).toEqual({ folderId: "home", ...preferenceQuery(chosen) });
    expect(listings()).toHaveLength(1);
    const listing = new URL(defined(listings()[0], "listing request"), "https://api.example").searchParams;
    expect(listing.get("resource_types")).toBe("folder,template");
    expect(listing.get("version")).toBe("latest");
    expect(listing.get("sort")).toBe("foldersFirst,-lastUpdatedOnTS");
    // A filter a folder's own contents do not take makes the listing a search of the folder.
    expect(defined(listings()[0], "listing request")).toContain("/search?");
    expect(listing.get("folder_id")).toBe("home");
    expect(listing.get("owned_by")).toBe("me");
    expect(listing.get("q")).toBe('([pv]"Female" OR [pv]"Male")');
    expect(host.grid()).toBe(false);
  });
  it("names the sort in an address that names no preference, when the profile keeps none", async () => {
    await open("/?folderId=home");
    expect(TestBed.inject(Router).url).toBe("/?folderId=home&sort=name");
    expect(listings()).toHaveLength(1);
  });
  it("leaves an address that names a preference as it is", async () => {
    api.profile.uiPreferences = { workspace: chosen };
    const host = await open("/?sort=name");
    expect(TestBed.inject(Router).url).toBe("/?sort=name");
    expect(host.filters.types).toEqual([]);
    expect(host.grid()).toBe(true);
  });
  it("passes every preference on to a link inside the Workspace, and saves each one chosen", async () => {
    const host = await open("/?resource_types=template&modified=week&version=latest&view=list");
    expect(host.navigationQuery({ folderId: "f" })).toEqual({
      sort: "name",
      resource_types: "template",
      modified: "week",
      version: "latest",
      view: "list",
      folderId: "f",
    });
    host.setFoldersFirst(true);
    await vi.waitFor(() =>
      expect(api.request).toHaveBeenCalledWith("/users/me", "PATCH", {
        "uiPreferences.workspace": {
          ...defaultPreferences(),
          resourceTypes: ["template"],
          modified: "week",
          version: "latest",
          viewMode: "list",
          foldersFirst: true,
        },
      }),
    );
  });
});
