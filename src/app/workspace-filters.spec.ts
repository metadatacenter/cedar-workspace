import type {} from "./settings";
import { TestBed } from "@angular/core/testing";
import { Router, provideRouter } from "@angular/router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Backend, HttpError } from "./backend.service";
import { emptyFilters } from "./listing-filters";
import type { Resource } from "./resource";
import { useDeploymentDomain } from "./resource-address";
import { testConfig } from "../testing/config";
import { Workspace } from "./workspace";

const base = "https://repo.example.org/";
const uuid = (n: number) => `00000000-0000-4000-8000-00000000000${n}`;
const home = "folders/" + uuid(1);
const study = "folders/" + uuid(2);
const folder = (id: string, name: string, pathInfo?: Resource[]): Resource => ({
  "@id": base + id,
  resourceType: "folder",
  "schema:name": name,
  currentUserPermissions: { capabilities: ["readResource", "createInFolder"] },
  pathInfo,
});
const path = [folder(home, "Ann"), folder(study, "Study")];

describe("Workspace listings with a filter of More filters", () => {
  let request: ReturnType<typeof vi.fn<(path: string, method?: string, body?: unknown) => Promise<{ data: unknown }>>>;
  let refuse: string | undefined;
  beforeEach(() => {
    useDeploymentDomain("example.org");
    refuse = undefined;
    request = vi.fn(async (at: string) => {
      if (at.startsWith("/search?") && refuse) throw new HttpError(400, refuse);
      // A search answers without the path that a folder's own contents come with.
      if (at.startsWith("/search?")) return { data: { resources: [], totalCount: 0 } };
      if (at.includes("/contents")) return { data: { resources: [], totalCount: 0, pathInfo: path } };
      return { data: folder(study, "Study", path) };
    });
    TestBed.configureTestingModule({
      imports: [Workspace],
      providers: [
        provideRouter([{ path: "**", children: [] }]),
        {
          provide: Backend,
          useValue: {
            init: vi.fn().mockResolvedValue(true),
            request,
            report: vi.fn().mockResolvedValue({ data: folder(study, "Study", path) }),
            profile: { homeFolderId: base + home },
            userPath: "/users/me",
            config: testConfig({
              templateDesignerFrontend: "https://designer.example",
              workspaceFrontend: "https://workspace.example",
              openViewBase: "https://openview.example",
            }),
          },
        },
      ],
    });
  });
  afterEach(() => {
    TestBed.resetTestingModule();
    useDeploymentDomain(null);
  });
  async function open(url: string) {
    const router = TestBed.inject(Router);
    await router.navigateByUrl(url);
    const fixture = TestBed.createComponent(Workspace);
    fixture.detectChanges();
    const settle = async () => {
      await new Promise((resolve) => setTimeout(resolve, 20));
      fixture.detectChanges();
    };
    await settle();
    const listings = () =>
      request.mock.calls.map(([at]) => new URL(at, "https://x")).filter((at) => at.searchParams.has("offset"));
    return {
      workspace: fixture.componentInstance, settle,
      last: () => listings().at(-1)!,
      address: () => router.parseUrl(router.url).queryParams as Record<string, string>,
      set: async (more: Parameters<Workspace["changeFilters"]>[0]["more"]) => {
        fixture.componentInstance.changeFilters({ ...emptyFilters(), more });
        await settle();
      },
    };
  }

  it("keeps filter edits separate from the draft until explicit submission", async () => {
    const page = await open("/dashboard?sort=name");
    expect(page.workspace.searchScope).toBe("");
    page.workspace.search = "Angular Migration";
    await page.set({ owner: ["me"] });
    expect(page.workspace.searchScope).toBe("MoreFilters.Recursive");
    expect(page.last().searchParams.has("q")).toBe(false);
    expect(page.workspace.search).toBe("Angular Migration");
    await page.set({ owner: ["me"], folder: "everywhere" });
    expect(page.workspace.searchScope).toBe("MoreFilters.Everywhere");
    page.workspace.submitSearch();
    await page.settle();
    expect(page.last().searchParams.get("q")).toBe("Angular Migration");
    expect(page.last().searchParams.get("owned_by")).toBe("me");
    page.workspace.search = "new draft";
    await TestBed.inject(Router).navigateByUrl("/dashboard?sort=name");
    expect(page.workspace.search).toBe("");
  });
  it("keeps the committed query through Type changes and respects an explicit clear", async () => {
    const page = await open("/dashboard?search=Female&sort=score");
    page.workspace.search = "draft";
    page.workspace.changeFilters({ ...emptyFilters(), types: ["field"] });
    await page.settle();
    expect(page.workspace.search).toBe("draft");
    expect(page.last().searchParams.get("q")).toBe("Female");
    page.workspace.setVersion("latest");
    await page.settle();
    expect(page.workspace.search).toBe("draft");
    expect(page.last().searchParams.get("q")).toBe("Female");
    page.workspace.submitSearch("");
    await page.settle();
    expect(page.workspace.search).toBe("");
    expect(page.address()).not.toHaveProperty("search");
  });
  it.each([
    ["field", "field"],
    ["value-constraint", "value-constraint"],
    ["template,field,value-constraint", "field,value-constraint"],
    ["template", undefined],
  ])("keeps compatible answer types from %s", async (types, expected) => {
    const page = await open("/dashboard?search=Female&sort=score&resource_types=" + types);
    expect(page.workspace.answerQuery()?.["resource_types"]).toBe(expected);
  });

  it("search the folder on show and everything inside it, and still say where it is", async () => {
    const page = await open(`/dashboard?folderId=${study}&sort=name`);
    expect(page.last().pathname).toMatch(/\/contents$/);
    await page.set({ status: "draft" });
    expect(page.last().pathname).toBe("/search");
    expect(page.last().searchParams.get("folder_id")).toBe(base + study);
    expect(page.workspace.path().map((above) => above["schema:name"])).toEqual(["Ann", "Study"]);
    expect(page.address()).toMatchObject({ folderId: study, publication_status: "draft" });
    expect(page.workspace.emptyText).toBe("Dashboard.NoMatches");
    await page.set({});
    expect(page.last().pathname).toMatch(/\/contents$/);
    expect(page.workspace.emptyText).toBe("Dashboard.NoItems");
  });
  it("know where the folder is when the page opens with the filter set", async () => {
    const page = await open(`/dashboard?folderId=${study}&sort=name&publication_status=draft`);
    expect(page.last().pathname).toBe("/search");
    expect(page.workspace.path().map((above) => above["schema:name"])).toEqual(["Ann", "Study"]);
  });
  it("take the folder along into a search made there, and back out of it", async () => {
    const page = await open(`/dashboard?folderId=${study}&sort=name&publication_status=draft`);
    page.workspace.submitSearch("gender");
    await page.settle();
    expect(page.address()).toMatchObject({ search: "gender", within: study, publication_status: "draft" });
    expect(page.last().searchParams.get("folder_id")).toBe(base + study);
    page.workspace.submitSearch("");
    await page.settle();
    expect(page.address()).toMatchObject({ folderId: study, publication_status: "draft" });
    expect(page.address()["within"]).toBeUndefined();
  });
  it("keep the order they were set in through a search, a change of folder and the way back", async () => {
    const order = (of: Record<string, unknown> = page.address()) =>
      Object.keys(of).filter((param) => ["within", "publication_status", "owned_by"].includes(param));
    const page = await open(`/dashboard?folderId=${study}&sort=name&publication_status=draft&owned_by=me`);
    page.workspace.submitSearch("gender");
    await page.settle();
    expect(order()).toEqual(["within", "publication_status", "owned_by"]);
    expect(order(page.workspace.answerQuery())).toEqual(["within", "publication_status", "owned_by"]);
    page.workspace.submitSearch("");
    await page.settle();
    expect(order()).toEqual(["publication_status", "owned_by"]);
    // Another folder, chosen where the one on show stood, is named before the filters set after it.
    await page.set({ folder: home, status: "draft", owner: ["me"] });
    expect(order()).toEqual(["within", "publication_status", "owned_by"]);
    expect(page.address()).toMatchObject({ folderId: study, sort: "name", within: home });
    // A folder set between two others stays there.
    await page.set({ status: "draft" });
    await page.set({ status: "draft", folder: home, owner: ["me"] });
    expect(order()).toEqual(["publication_status", "within", "owned_by"]);
    page.workspace.submitSearch("gender");
    await page.settle();
    expect(order()).toEqual(["publication_status", "within", "owned_by"]);
  });
  it("show what the server says of a search it refuses", async () => {
    refuse = "The query has an unbalanced parenthesis.";
    const page = await open("/dashboard?search=(gender&sort=score&publication_status=draft");
    expect(page.workspace.listingFailed()).toBe(true);
    expect(page.workspace.error()).toBe(refuse);
  });
  it("go along to a search among answers, apart from those that find instances", async () => {
    const page = await open(`/dashboard?search=gender&sort=score&owned_by=me&field=disease|CRC`);
    expect(page.workspace.answerQuery()).toMatchObject({ owned_by: "me" });
    expect(page.workspace.answerQuery()).not.toHaveProperty("field");
  });
  it("go along to another folder, which then names itself", async () => {
    const page = await open(`/dashboard?folderId=${study}&sort=name&owned_by=me`);
    expect(page.workspace.place).toEqual({ folder: study });
    expect(page.workspace.navigationQuery({ folderId: home })).toMatchObject({ folderId: home, owned_by: "me" });
    expect(page.workspace.navigationQuery({ folderId: home })).not.toHaveProperty("within");
  });
  it("fit in one request, or do not", async () => {
    const page = await open("/dashboard?sort=name");
    const answers = (length: number) => ({
      ...emptyFilters(), more: { answer: { answers: ["x".repeat(length)], any: false, whole: false } },
    });
    expect(page.workspace.fits(answers(7000))).toBe(true);
    expect(page.workspace.fits(answers(8000))).toBe(false);
  });
});
