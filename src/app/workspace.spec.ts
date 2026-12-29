import { ComponentFixture, TestBed } from "@angular/core/testing";
import { provideRouter, Router } from "@angular/router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Workspace, actions } from "./workspace";
import { I18n } from "./i18n";
import { Backend } from "./backend.service";
import { Config, Resource } from "./resource";
import { useDeploymentApi, useDeploymentDomain } from "./resource-address";
import { statusRegionDelay } from "./status-region";
import { By } from "@angular/platform-browser";
import { ResourceDialog } from "./resource-dialog";
import { defined } from "../testing/defined";
import { deferred } from "../testing/deferred";
import { host } from "../testing/host";
import { instance, instances } from "../testing/instance";
import { testConfig } from "../testing/config";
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
const config = testConfig({
  resourceRestAPI: "https://api.example",
  templateDesignerFrontend: "https://designer.example",
  workspaceFrontend: "https://workspace.example",
  openViewBase: "https://openview.example",
});
describe("Angular Workspace", () => {
  afterEach(() => vi.unstubAllGlobals());
  let api: {
    init: ReturnType<typeof vi.fn>;
    request: ReturnType<typeof vi.fn>;
    report: ReturnType<typeof vi.fn>;
    profile: { homeFolderId: string; "@id"?: string };
    config: Config;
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
      report: vi.fn().mockResolvedValue({
        data: {
          ...template,
          currentUserPermissions: {
            capabilities: ["readResource"],
            availableActions: ["populate"],
          },
        },
      }),
      profile: { homeFolderId: "home" },
      config,
    };
    TestBed.configureTestingModule({
      imports: [Workspace],
      providers: [provideRouter([]), { provide: Backend, useValue: api }],
    });
  });
  async function render() {
    const f = TestBed.createComponent(Workspace);
    f.detectChanges();
    await vi.waitFor(() =>
      expect(f.componentInstance.currentFolder()).toBeDefined(),
    );
    await f.whenStable();
    f.detectChanges();
    return f;
  }
  for (const sharing of ["", "shared-with-me", "shared-with-everybody"])
    for (const search of ['  publisher:"City of New York"  ', "   "])
      for (const list of [false, true])
        it(`retains sharing when submitting or clearing a search: sharing=${sharing}, search=${search}, list=${list}`, async () => {
          const fixture = await render();
          const workspace = fixture.componentInstance;
          workspace.params = new URLSearchParams({ sort: "name", offset: "50", ...(sharing ? { sharing } : {}) });
          workspace.grid.set(!list);
          workspace.search = search;
          const navigate = vi.spyOn(TestBed.inject(Router), "navigate").mockResolvedValue(true);
          workspace.submitSearch();
          // A folder is what an empty search would return to, and it is on show already.
          if (!sharing && !search.trim()) return expect(navigate).not.toHaveBeenCalled();
          expect(navigate).toHaveBeenCalledWith(["/dashboard"], {
            queryParams: {
              sort: "name",
              ...(list ? { view: "list" } : {}),
              ...(sharing ? { sharing } : {}),
              ...(search.trim() ? { search: search.trim() } : {}),
            },
          });
        });
  describe("the open folder's Permissions button", () => {
    const reports: Resource = { ...folder, "@id": "reports", "schema:name": "Reports" };
    const button = (f: ComponentFixture<Workspace>) => host(f).querySelector<HTMLButtonElement>(".folder-permissions");
    /** Workspace showing the listing `query` asks for, with `open` as the folder the server describes. */
    async function listing(query: Record<string, string>, open: Resource = reports) {
      const f = await render();
      api.request.mockImplementation(async (path: string) => ({
        data: path.includes("/contents") || path.includes("/search")
          ? { resources: [template], totalCount: 1, pathInfo: [folder, open] }
          : open,
      }));
      f.componentInstance.params = new URLSearchParams(query);
      f.componentInstance.folder = query["folderId"] ?? "home";
      await f.componentInstance.load();
      await f.whenStable();
      f.detectChanges();
      return f;
    }
    it("opens the folder's permissions", async () => {
      const f = await listing({ folderId: "reports" });
      expect(button(f)?.getAttribute("aria-label")).toBe("Folder permissions");
      button(f)?.click();
      expect(f.componentInstance.dialog()).toEqual({
        action: "permissions", resource: reports, folder: "reports", from: "folder",
      });
    });
    it("is absent on Home, which is never shared", async () => {
      expect(button(await listing({ folderId: "home" }, folder))).toBeNull();
    });
    const elsewhere: Record<string, string>[] = [
      { search: "form" },
      { sharing: "shared-with-me" },
      { viewMode: "view-special-folders" },
    ];
    for (const query of elsewhere)
      it(`is absent where no folder is open: ${JSON.stringify(query)}`, async () => {
        expect(button(await listing(query))).toBeNull();
      });
    it("is absent when the folder cannot be read", async () => {
      const closed = { ...reports, currentUserPermissions: { capabilities: [] } };
      expect(button(await listing({ folderId: "reports" }, closed))).toBeNull();
    });
    it("stays while the listing loads again, and leaves when that fails", async () => {
      const f = await listing({ folderId: "reports" });
      const answer = deferred<{ data: unknown }>();
      api.request.mockImplementation(() => answer.promise);
      const again = f.componentInstance.load();
      f.detectChanges();
      expect(button(f)?.disabled).toBe(true);
      answer.reject(new Error("You do not have read access to the folder"));
      await again;
      f.detectChanges();
      expect(button(f)).toBeNull();
    });
  });
  it("identifies the current creator and modifier by ID, not display name", async () => {
    api.profile["@id"] = "https://metadatacenter.org/users/me";
    const f = await render();
    const resource: Resource = {
      ...template,
      "pav:createdBy": api.profile["@id"],
      "oslc:modifiedBy": "https://metadatacenter.org/users/other",
      createdByUserName: "Same Name",
      lastUpdatedByUserName: "Same Name",
    };
    f.componentInstance.selected.set(resource);
    f.detectChanges();
    const bylines = () =>
      [...host(f).querySelectorAll(".information dd small")]
        .map((el) => el.textContent?.trim());
    expect(bylines()).toEqual(["by you", "by Same Name"]);
    f.componentInstance.selected.set({
      ...resource,
      "oslc:modifiedBy": api.profile["@id"],
      lastUpdatedByUserName: undefined,
    });
    f.detectChanges();
    expect(bylines()).toEqual(["by you", "by you"]);
    expect(f.componentInstance.attribution(undefined, "Same Name")).toBe("by Same Name");
    expect(f.componentInstance.attribution()).toBe("");
  });
  it("shows you for the current owner while preserving other and unknown owners", async () => {
    api.profile["@id"] = "https://metadatacenter.org/users/me";
    const f = await render();
    for (const [ownedBy, ownedByUserName, expected] of [
      [api.profile["@id"], "Same Name", "you"],
      [api.profile["@id"], undefined, "you"],
      ["https://metadatacenter.org/users/other", "Same Name", "Same Name"],
      [undefined, "Same Name", "Same Name"],
      [undefined, undefined, "—"],
    ]) {
      f.componentInstance.selected.set({ ...template, ownedBy, ownedByUserName });
      f.detectChanges();
      const label = [...host(f).querySelectorAll(".information dt")]
        .find((el) => el.textContent?.trim() === "Owner");
      expect(label?.nextElementSibling?.textContent?.trim()).toBe(expected);
    }
  });
  it("shows one friendly modified column and retains its timestamp for hover", async () => {
    const f = await render();
    const stamp = new Date(f.componentInstance.now() - 180_000).toISOString();
    f.componentInstance.rows.set([{ ...template, "pav:lastUpdatedOn": stamp }]);
    f.detectChanges();
    const table = defined(host(f).querySelector("table"), "listing table");
    expect(
      [...table.querySelectorAll("th")].map((th) => th.textContent?.trim()),
    ).toEqual(["Name", "Last modified", "Actions"]);
    const time = defined(table.querySelector("time"), "modified time");
    expect(time.textContent?.trim()).toBe("3 minutes ago");
    expect(time.getAttribute("datetime")).toBe(stamp);
    expect(time.getAttribute("data-cedar-help")).toBe(stamp);
    const navigate = vi.spyOn(TestBed.inject(Router), "navigate");
    defined(table.querySelectorAll("th button")[1], "second sort button")
      .dispatchEvent(new MouseEvent("click"));
    // Vitest types a matcher as `any`, so the spec holds it as `unknown` before placing it in an object.
    const sorted: unknown = expect.objectContaining({ sort: "-lastUpdatedOnTS" });
    expect(navigate).toHaveBeenCalledWith([], expect.objectContaining({ queryParams: sorted }));
  });
  it("lists version and status after Last modified, blank for instances and folders", async () => {
    const f = await render();
    f.componentInstance.grid.set(false);
    f.componentInstance.rows.set([
      { ...template, "@id": "t", "pav:version": "1.2.0", "bibo:status": "bibo:published" },
      { ...template, "@id": "e", resourceType: "element" },
      { ...template, "@id": "i", resourceType: "instance", "pav:version": "1.0.0" },
      { ...folder, "@id": "f" },
    ]);
    f.detectChanges();
    const table = defined(host(f).querySelector("table"), "listing table");
    expect(
      [...table.querySelectorAll("th")].map((th) => th.textContent?.trim()),
    ).toEqual(["Name", "Last modified", "Version", "Actions"]);
    expect(
      [...table.querySelectorAll("tbody tr")].map((tr) =>
        tr.querySelectorAll("td")[2]?.textContent?.replace(/\s+/g, " ").trim(),
      ),
    ).toEqual(["1.2.0 · Published", "Unversioned · —", "", ""]);
    // The grid shows version and status on each card instead.
    f.componentInstance.grid.set(true);
    f.detectChanges();
    expect(
      [...table.querySelectorAll("th")].map((th) => th.textContent?.trim()),
    ).toEqual(["Name", "Last modified", "Actions"]);
    expect(defined(table.querySelector("tbody tr"), "first row").querySelectorAll("td").length).toBe(3);
  });
  it("renders the table and destinations with empty information until selection", async () => {
    vi.stubGlobal("innerWidth", 1440);
    const f = await render();
    const el = host(f);
    expect(el.querySelectorAll("table").length).toBe(1);
    expect(el.querySelectorAll(".destinations a").length).toBe(4);
    expect(
      [...el.querySelectorAll("[role=tab]")].map((e) => e.textContent?.trim()),
    ).toEqual([]);
    expect(f.componentInstance.selected()).toBeUndefined();
    expect(el.querySelector(".information")?.textContent).toContain(
      "Select an item to see its details",
    );
    await f.componentInstance.select(template);
    await f.componentInstance.load();
    await f.whenStable();
    f.detectChanges();
    expect(f.componentInstance.selected()).toBeUndefined();
    expect(el.querySelector(".information h2")).toBeNull();
    // The header's menu links to the Categories page.
    const page = [...el.children].filter((child) => !child.matches("header")).map((child) => child.textContent);
    expect(page.join(" ")).toContain("Select an item to see its details");
    expect(page.join(" ")).not.toMatch(/Categories|Tile view|Filter by type/);
  });
  it.each(["folder", "instance", "template", "element", "field"] as const)(
    "shows Version only for versioned schema resources: %s",
    async (resourceType) => {
      const f = await render();
      const r: Resource = { ...template, resourceType };
      api.report.mockResolvedValue({ data: r });
      // Selecting another resource must also leave any previous Version view.
      f.componentInstance.tab = "version";
      await f.componentInstance.select(r);
      f.detectChanges();
      const tabs = [...host(f).querySelectorAll('[role="tab"]')].map((tab) =>
        instance(tab, HTMLElement, "tab"),
      );
      expect(tabs.map((tab) => tab.textContent?.trim())).toEqual(
        resourceType === "folder" || resourceType === "instance" ? ["Details"] : ["Details", "Version"],
      );
      expect(tabs[0]?.getAttribute("aria-selected")).toBe("true");
      if (tabs.length === 2) {
        const versionTab = defined(tabs[1], "Version tab");
        versionTab.click();
        f.detectChanges();
        expect(versionTab.getAttribute("aria-selected")).toBe("true");
      }
    },
  );
  it("ends Details with the artifact's categories, and says nothing of an artifact without any", async () => {
    const path = (...names: string[]) =>
      ["CEDAR", ...names].map((name) => ({ "@id": name, "schema:name": name }));
    const f = await render();
    const lastSection = () => defined([...host(f).querySelectorAll(".information .info-section")].at(-1), "last section");
    api.report.mockResolvedValue({ data: { ...template, categories: [path("Clinical"), path("Biology", "Assay")] } });
    await f.componentInstance.select(template);
    f.detectChanges();
    expect(lastSection().querySelector(".description-heading")?.textContent?.trim()).toBe("Categories");
    expect([...lastSection().querySelectorAll("li")].map((e) => e.textContent?.trim())).toEqual([
      "Biology / Assay",
      "Clinical",
    ]);
    expect(lastSection().querySelector("a, button, input")).toBeNull();
    for (const categories of [[], undefined]) {
      api.report.mockResolvedValue({ data: { ...template, categories } });
      await f.componentInstance.select({ ...template, categories });
      f.detectChanges();
      expect(host(f).querySelector(".information .category-list")).toBeNull();
      expect(lastSection().querySelector("cedar-description-editor")).not.toBeNull();
    }
  });
  it("hands focus from a page button the new page disables to the other one", async () => {
    // A browser takes focus from a disabled control only when it next draws the page, which can
    // come after the listing returns focus. This environment never takes it, so the listing must.
    api.request.mockImplementation(async (path: string) => ({
      data: path.includes("/contents")
        ? { resources: [template], totalCount: 51, pathInfo: [folder] }
        : folder,
    }));
    const f = await render();
    const el = host(f);
    const button = (label: string) =>
      defined(
        instances(el.querySelectorAll(".paging button"), HTMLButtonElement, "paging button").find(
          (b) => b.textContent?.trim() === label,
        ),
        `${label} button`,
      );
    button("Next").focus();
    f.componentInstance.page(1);
    await vi.waitFor(() => {
      f.detectChanges();
      expect(f.componentInstance.offset()).toBe(50);
      expect(f.componentInstance.loading()).toBe(false);
      expect(button("Next").disabled).toBe(true);
      expect(document.activeElement).toBe(button("Previous"));
    });
  });
  it("hydrates Populate from the report even when listings omit available actions", async () => {
    const f = await render();
    expect(
      host(f).querySelector('[aria-label="Populate template"]'),
    ).not.toBeNull();
    expect(api.report).toHaveBeenCalledWith(template, expect.any(AbortSignal));
  });
  it("keeps the table while navigation and information panels collapse independently", async () => {
    vi.stubGlobal("innerWidth", 1440);
    const f = await render();
    instance(
      host(f).querySelector('[aria-label="Collapse navigation"]'),
      HTMLElement,
      "Collapse navigation control",
    ).click();
    f.detectChanges();
    expect(host(f).querySelector(".destinations")).toBeNull();
    expect(host(f).querySelector("table")).not.toBeNull();
    instance(
      host(f).querySelector('[aria-label="Collapse information"]'),
      HTMLElement,
      "Collapse information control",
    ).click();
    f.detectChanges();
    expect(host(f).querySelector("[role=tablist]")).toBeNull();
    expect(
      host(f).querySelector('[aria-label="Expand navigation"]'),
    ).not.toBeNull();
  });
  it("keeps row selection from disabling New Folder in the current folder", async () => {
    const f = await render();
    await f.componentInstance.select(template);
    f.detectChanges();
    expect(f.componentInstance.currentFolder()).toEqual(folder);
    expect(
      instance(host(f).querySelector(".new-menu button"), HTMLButtonElement, "New button").disabled,
    ).toBe(false);
  });
  it("ignores late detail responses when a newer item is selected", async () => {
    const f = await render();
    const report = deferred<{ data: Resource }>();
    api.report
      .mockReturnValueOnce(report.promise)
      .mockResolvedValueOnce({
        data: { ...template, "@id": "newer", "schema:name": "Newer" },
      });
    const old = f.componentInstance.select(template);
    await f.componentInstance.select({ ...template, "@id": "newer" });
    report.resolve({ data: template });
    await old;
    expect(f.componentInstance.selected()?.["@id"]).toBe("newer");
  });
  it("keeps listed rows when an optional template report fails", async () => {
    api.report.mockRejectedValue(new Error("Unavailable report"));
    const f = await render();
    expect(f.componentInstance.rows()).toEqual([template]);
    expect(f.componentInstance.error()).toBe("");
  });
  // Back and Forward can show another folder while a dialog is open, as they still work beside a
  // modal dialog. A new folder goes where its dialog was opened.
  it("creates a new folder in the folder shown when its dialog opened", async () => {
    const f = await render();
    const workspace = f.componentInstance;
    const menu = instance(host(f).querySelector(".new-menu"), HTMLDetailsElement, "New menu");
    menu.open = true;
    const item = instance(menu.querySelector("nav button"), HTMLButtonElement, "New folder item");
    item.focus();
    workspace.openNew("new-folder");
    // Closing the menu hides the item, so New holds focus for the dialog to return it to.
    expect(document.activeElement).toBe(menu.querySelector("summary"));
    expect(menu.open).toBe(false);
    // This environment has no modal dialogs.
    Object.defineProperty(HTMLDialogElement.prototype, "showModal", {
      configurable: true,
      value: function (this: HTMLDialogElement) {
        this.open = true;
      },
    });
    try {
      f.detectChanges();
      workspace.folder = "elsewhere";
      f.detectChanges();
      const dialog = f.debugElement.query(By.directive(ResourceDialog));
      expect(instance(dialog.componentInstance, ResourceDialog, "Resource dialog").folder).toBe("home");
    } finally {
      f.destroy();
      Reflect.deleteProperty(HTMLDialogElement.prototype, "showModal");
    }
  });
  it("opens Permissions without changing the workspace route or its selected listing", async () => {
    const f = await render();
    const before = window.location.href;
    const rows = f.componentInstance.rows();
    await f.componentInstance.act("permissions", template);
    expect(f.componentInstance.dialog()).toEqual({
      action: "permissions",
      resource: template,
      folder: f.componentInstance.folder,
    });
    expect(window.location.href).toBe(before);
    expect(f.componentInstance.rows()).toBe(rows);
  });
  // OpenView serves a resource made open and anything inside an open folder. The
  // listing says which through isOpen and isOpenImplicitly.
  for (const [label, state, offered] of [
    ["made open", { isOpen: true }, true],
    ["inside an open folder", { isOpenImplicitly: true }, true],
    ["neither made open nor inside an open folder", {}, false],
  ] as const) {
    it(`${offered ? "offers" : "does not offer"} OpenView for a resource ${label}`, async () => {
      const listed: Resource = { ...template, ...state };
      api.request.mockImplementation(async (path: string) => ({
        data:
          path.includes("/contents") || path.includes("/search")
            ? { resources: [listed], totalCount: 1, pathInfo: [folder] }
            : folder,
      }));
      const f = await render();
      const link = host(f).querySelector('a[href^="https://openview.example/"]');
      expect(link !== null).toBe(offered);
      expect(
        actions(listed, TestBed.inject(I18n)).find((a) => a.id === "openview")
          ?.enabled,
      ).toBe(offered);
    });
  }
  // An account created when CEDAR ran on metadatacenter.net keeps its home folder on that base, while
  // the deployment mints on .org and expands a short selector onto .org.
  describe("an account whose home folder is on an earlier domain's base", () => {
    const uuid = "7f0a0f3e-f0e5-4c29-85fa-e646e0fbee22";
    const home = `https://repo.metadatacenter.net/folders/${uuid}`;
    // The backend answers with the folder asked for, as the server does.
    const useHome = (id: string) => {
      const current = { ...folder, "@id": id };
      api.profile.homeFolderId = id;
      api.request = vi.fn(async (path: string) => ({
        data:
          path.includes("/contents") || path.includes("/search")
            ? { resources: [template], totalCount: 1, pathInfo: [current] }
            : current,
      }));
    };
    beforeEach(() => {
      useDeploymentApi("https://resource.metadatacenter.org");
      useHome(home);
    });
    afterEach(() => useDeploymentDomain(null));
    const requested = () => api.request.mock.calls.map(([path]) => String(path));
    it("reads the home folder and its contents by their full identifier", async () => {
      await render();
      const folderRequests = requested().filter((path) => path.startsWith("/folders/"));
      expect(folderRequests.length).toBeGreaterThan(0);
      for (const path of folderRequests)
        expect(path.startsWith(`/folders/${encodeURIComponent(home)}`)).toBe(true);
    });
    it("hands the full identifier to Designer as the folder to create in", async () => {
      const f = await render();
      const link = new URL(f.componentInstance.createLink("templates"));
      expect(link.searchParams.get("folderId")).toBe(home);
    });
    it("still shortens a folder the deployment minted", async () => {
      useHome(`https://repo.metadatacenter.org/folders/${uuid}`);
      const f = await render();
      expect(requested()).toContain(`/folders/${uuid}`);
      expect(new URL(f.componentInstance.createLink("templates")).searchParams.get("folderId")).toBe(
        `folders/${uuid}`,
      );
    });
  });
  // The information panel decides by the resource's path once it has one, so a
  // stale listing flag neither shows the link nor hides it.
  describe("the information panel's OpenView link", () => {
    // The deployment mints on .orgx, so its identities are addressed in the compact form.
    beforeEach(() => useDeploymentDomain("metadatacenter.orgx"));
    afterEach(() => useDeploymentDomain(null));
    const uuid = "0f1e2d3c-4b5a-4968-8776-655443322110";
    const artifact: Resource = {
      ...template,
      "@id": `https://repo.metadatacenter.orgx/templates/${uuid}`,
    };
    const openFolder: Resource = {
      "@id": "shared",
      resourceType: "folder",
      "schema:name": "Shared",
      isOpen: true,
    };
    const closedFolder: Resource = { ...openFolder, isOpen: false };
    const headings = (f: ComponentFixture<Workspace>) =>
      [...host(f).querySelectorAll(".info-section .description-heading")].map(
        (h) => h.textContent?.trim(),
      );
    const cases: [string, Resource, boolean][] = [
      ["made open", { ...artifact, isOpen: true, pathInfo: [folder, artifact] }, true],
      [
        "inside an open folder",
        { ...artifact, isOpenImplicitly: true, pathInfo: [folder, openFolder, artifact] },
        true,
      ],
      [
        "whose listing says a folder above is open when its path says none is",
        { ...artifact, isOpenImplicitly: true, pathInfo: [folder, closedFolder, artifact] },
        false,
      ],
      ["neither made open nor inside an open folder", { ...artifact, pathInfo: [folder, artifact] }, false],
    ];
    for (const [label, selected, offered] of cases) {
      it(`${offered ? "follows" : "is absent from"} the Identifier for a resource ${label}`, async () => {
        const f = await render();
        f.componentInstance.selected.set(selected);
        f.detectChanges();
        const shown = headings(f);
        if (!offered) {
          expect(shown).not.toContain("OpenView");
          return;
        }
        expect(shown[shown.indexOf("Identifier") + 1]).toBe("OpenView");
        const link = instance(host(f).querySelector(".open-view a"), HTMLAnchorElement, "OpenView link");
        // The compact typed address, not the full IRI.
        expect(link.getAttribute("href")).toBe(`https://openview.example/templates/${uuid}`);
        expect(link.textContent?.trim()).toBe(link.getAttribute("href"));
        expect(link.target).toBe("_blank");
        expect(link.rel).toBe("noopener noreferrer");
      });
    }
    it("is absent where the deployment does not run OpenView", async () => {
      vi.stubGlobal("makeOpenEnabled", false);
      const f = await render();
      f.componentInstance.selected.set({ ...artifact, isOpen: true, pathInfo: [folder, artifact] });
      f.detectChanges();
      expect(headings(f)).not.toContain("OpenView");
    });
    it("copies the link and says a link was copied", async () => {
      const writeText = vi.fn().mockResolvedValue(undefined);
      // jsdom has no clipboard, and replacing navigator wholesale loses its prototype.
      Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
      try {
        const f = await render();
        f.componentInstance.selected.set({ ...artifact, isOpen: true, pathInfo: [folder, artifact] });
        f.detectChanges();
        const copy = instance(
          host(f).querySelector(".open-view .copy-icon"),
          HTMLButtonElement,
          "copy button",
        );
        expect(copy.getAttribute("aria-label")).toBe("Copy OpenView link");
        copy.click();
        await vi.waitFor(() =>
          expect(f.componentInstance.notice()).toBe("Link copied."),
        );
        expect(writeText).toHaveBeenCalledWith(`https://openview.example/templates/${uuid}`);
      } finally {
        Reflect.deleteProperty(navigator, "clipboard");
      }
    });
  });
  // Beside each copy control, the panel previews an artifact it names, opens a folder
  // it names, and opens the OpenView address it shows.
  describe("the information panel's row actions", () => {
    const actionLabels = (el: HTMLElement) =>
      [...el.querySelectorAll(".detail-action")].map((a) => a.getAttribute("aria-label"));
    const folderQuery = (a: Element | null) =>
      new URL(defined(a?.getAttribute("href"), "link address"), "https://workspace.example").searchParams.get(
        "folderId",
      );
    it("previews each artifact the user may read, and none they may not", async () => {
      const f = await render();
      const source: Resource = { ...template, "@id": "source", "schema:name": "Source" };
      const latest: Resource = { ...template, "@id": "latest", "schema:name": "Latest", "pav:version": "0.0.2" };
      const older: Resource = { ...template, "@id": "older", "pav:version": "0.0.0", activeUserCanRead: false };
      const selected: Resource = {
        ...template,
        "pav:version": "0.0.1",
        pathInfo: [folder, template],
        derivedFrom: source,
        versions: [latest, { ...template, "pav:version": "0.0.1" }, older],
      };
      f.componentInstance.selected.set(selected);
      f.detectChanges();
      const el = host(f);
      expect(actionLabels(el)).toEqual(["Open location", "Permissions", "Preview Source", "Preview A template"]);
      instance(el.querySelector('[aria-label="Preview Source"]'), HTMLButtonElement, "Preview Source button").click();
      expect(f.componentInstance.preview()).toBe(source);
      f.componentInstance.preview.set(null);
      f.componentInstance.tab = "version";
      f.detectChanges();
      // The latest version is previewable; the older one is withheld from the user.
      expect(actionLabels(el)).toEqual(["Preview Latest", "Preview Latest"]);
      expect(el.querySelector(".previous-versions .detail-action")).toBeNull();
    });
    it("opens a folder from its Location and its Identifier rather than previewing it", async () => {
      const f = await render();
      const child: Resource = { ...folder, "@id": "child", "schema:name": "Child" };
      f.componentInstance.selected.set({ ...child, pathInfo: [folder, child] });
      f.detectChanges();
      const el = host(f);
      expect(actionLabels(el)).toEqual(["Open location", "Permissions", "Open folder"]);
      expect(folderQuery(el.querySelector('[aria-label="Open location"]'))).toBe("home");
      expect(folderQuery(el.querySelector('[aria-label="Open folder"]'))).toBe("child");
      // Moving within Workspace is not opening a new tab, so it is not drawn as one.
      expect(
        [...el.querySelectorAll(".detail-action svg")].map((svg) => svg.getAttribute("data-cedar-icon")),
      ).toEqual(["go-to", "permissions", "go-to"]);
    });
    it("opens the OpenView address in a new tab", async () => {
      const f = await render();
      const selected: Resource = { ...template, isOpen: true, pathInfo: [folder, template] };
      f.componentInstance.selected.set(selected);
      f.detectChanges();
      const link = instance(
        host(f).querySelector(".open-view .detail-action"),
        HTMLAnchorElement,
        "Open in OpenView link",
      );
      expect(link.getAttribute("aria-label")).toBe("Open in OpenView");
      expect(link.querySelector("svg")?.getAttribute("data-cedar-icon")).toBe("external");
      expect(link.getAttribute("href")).toBe(f.componentInstance.openView(selected));
      expect(link.target).toBe("_blank");
      expect(link.rel).toBe("noopener noreferrer");
    });
    it("opens OpenView from the menu with neither opener nor referrer", async () => {
      const f = await render();
      const open = vi.spyOn(window, "open").mockReturnValue(null);
      try {
        const selected: Resource = { ...template, isOpen: true, pathInfo: [folder, template] };
        await f.componentInstance.act("openview", selected);
        expect(open).toHaveBeenCalledWith(
          f.componentInstance.openView(selected),
          "_blank",
          "noopener,noreferrer",
        );
      } finally {
        open.mockRestore();
      }
    });
    it.each([
      ["https://doi.org/10.1234/abc", "https://doi.org/10.1234/abc"],
      ["10.1234/abc", null],
      ["/logout", null],
      ["mailto:someone@example.org", null],
      ["javascript:alert(1)", null],
    ])("links the DOI %s only when it is a web address", async (doi, href) => {
      const f = await render();
      f.componentInstance.selected.set({ ...template, doi, pathInfo: [folder, template] });
      f.detectChanges();
      const section = [...host(f).querySelectorAll(".info-section")].find(
        (s) => s.querySelector(".description-heading")?.textContent?.trim() === "DOI",
      );
      expect(section?.textContent).toContain(doi);
      const link = section?.querySelector("a");
      if (href === null) {
        expect(link).toBeNull();
        return;
      }
      const anchor = instance(link, HTMLAnchorElement, "DOI link");
      expect(anchor.getAttribute("href")).toBe(href);
      expect(anchor.target).toBe("_blank");
      expect(anchor.rel).toBe("noopener noreferrer");
    });
  });
  it("exposes the artifact action set and gates it using the server capabilities", () => {
    const list = actions(template, TestBed.inject(I18n));
    expect(list.find((a) => a.id === "permissions")).toEqual({
      id: "permissions",
      label: "Permissions",
      enabled: true,
    });
    expect(list.map((a) => a.id)).toEqual([
      "populate",
      "open",
      "permissions",
      "copy",
      "download",
      "move",
      "rename",
      "publish",
      "draft",
      "delete",
      "make-open",
      "make-not-open",
      "openview",
    ]);
    expect(list.find((a) => a.id === "delete")?.enabled).toBe(false);
    expect(list.find((a) => a.id === "open")?.enabled).toBe(true);
  });
  for (const resourceType of [
    "template",
    "element",
    "field",
    "instance",
    "folder",
  ] as const) {
    for (const editable of [false, true]) {
      it(`renders applicable menu actions for ${editable ? "editable" : "read-only"} ${resourceType} resources`, async () => {
        vi.stubGlobal("makeOpenEnabled", true);
        const f = await render();
        const resource: Resource = {
          ...template,
          resourceType,
          pathInfo: [folder],
          currentUserPermissions: {
            capabilities: [
              "readResource",
              ...(editable
                ? [
                    "copyFromResource",
                    "moveResource",
                    "updateResource",
                    "deleteResource",
                  ]
                : []),
            ],
            availableActions: editable
              ? ["populate", "publish", "enableOpenView"]
              : [],
          },
        };
        api.report.mockResolvedValue({ data: resource });
        f.componentInstance.rows.set([resource]);
        f.detectChanges();
        instance(
          host(f).querySelector('[aria-label="Actions for A template"]'),
          HTMLButtonElement,
          "actions button",
        ).click();
        await f.whenStable();
        f.detectChanges();
        const buttons = instances(host(f).querySelectorAll(".resource-menu button"), HTMLButtonElement, "menu item");
        expect(buttons.map((b) => b.textContent?.trim())).toEqual([
          ...(resourceType === "template" ? ["Populate"] : []),
          "Open",
          "Permissions",
          ...(resourceType !== "folder" ? ["Copy", "Download"] : []),
          "Move",
          "Rename",
          ...(["folder", "instance"].includes(resourceType)
            ? []
            : ["Publish", "Create Draft"]),
          "Delete",
          "Enable OpenView",
          "Disable OpenView",
          "Open in OpenView",
        ]);
        const disabled = (name: string) =>
          defined(
            buttons.find((b) => b.textContent?.trim() === name),
            `${name} item`,
          ).disabled;
        expect(disabled("Permissions")).toBe(false);
        if (resourceType !== "folder") {
          expect(disabled("Copy")).toBe(!editable);
          expect(disabled("Download")).toBe(false);
        }
        if (resourceType === "template")
          expect(disabled("Populate")).toBe(!editable);
        expect(disabled("Delete")).toBe(!editable);
        expect(disabled("Enable OpenView")).toBe(!editable);
        const act = vi.spyOn(f.componentInstance, "act");
        buttons
          .find((b) => b.textContent?.trim() === "Disable OpenView")
          ?.click();
        expect(act).not.toHaveBeenCalled();
      });
    }
  }
  it("shows published lifecycle actions from the fresh report and leaves disabled features visible", async () => {
    vi.stubGlobal("makeOpenEnabled", false);
    const f = await render();
    api.report.mockResolvedValue({
      data: {
        ...template,
        isOpen: true,
        currentUserPermissions: {
          capabilities: ["readResource"],
          availableActions: ["createDraft", "disableOpenView"],
        },
      },
    });
    instance(
      host(f).querySelector('[aria-label="Actions for A template"]'),
      HTMLButtonElement,
      "actions button",
    ).click();
    await f.whenStable();
    f.detectChanges();
    const button = (label: string) =>
      defined(
        instances(host(f).querySelectorAll(".resource-menu button"), HTMLButtonElement, "menu item").find(
          (b) => b.textContent?.trim() === label,
        ),
        `${label} item`,
      );
    expect(button("Create Draft").disabled).toBe(false);
    for (const label of [
      "Publish",
      "Enable OpenView",
      "Disable OpenView",
      "Open in OpenView",
    ])
      expect(button(label).disabled).toBe(true);
    window.dispatchEvent(new Event("resize"));
    f.detectChanges();
    expect(host(f).querySelector(".resource-menu")).toBeNull();
  });
  it("closes the artifact menu when focus leaves it and its button, and only then", async () => {
    const f = await render();
    const el = host(f);
    const trigger = instance(
      el.querySelector('[aria-label="Actions for A template"]'),
      HTMLButtonElement,
      "actions button",
    );
    trigger.click();
    await f.whenStable();
    f.detectChanges();
    const items = [...el.querySelectorAll(".resource-menu button")];
    const leave = (from: Element, to: Element | null) => {
      from.dispatchEvent(new FocusEvent("focusout", { bubbles: true, relatedTarget: to }));
      f.detectChanges();
    };
    const firstItem = defined(items[0], "first menu item");
    const secondItem = defined(items[1], "second menu item");
    leave(firstItem, secondItem);
    leave(secondItem, trigger);
    leave(secondItem, null);
    expect(el.querySelector(".resource-menu")).not.toBeNull();
    const outside = instance(
      el.querySelector('[aria-label="Refresh workspace"]'),
      HTMLButtonElement,
      "Refresh button",
    );
    outside.focus();
    leave(trigger, outside);
    expect(el.querySelector(".resource-menu")).toBeNull();
    expect(document.activeElement).toBe(outside);
  });
  it("closes the header menus and the New menu when focus leaves them", async () => {
    const f = await render();
    const el = host(f);
    const outside = instance(
      el.querySelector('[aria-label="Refresh workspace"]'),
      HTMLButtonElement,
      "Refresh button",
    );
    const menus = instances(el.querySelectorAll(".header-menu, .new-menu"), HTMLDetailsElement, "menu");
    expect(menus).toHaveLength(3);
    for (const menu of menus) {
      menu.open = true;
      const [firstLink, secondLink] = menu.querySelectorAll("nav a, nav button");
      const first = defined(firstLink, "first menu link");
      const second = defined(secondLink, "second menu link");
      first.dispatchEvent(new FocusEvent("focusout", { bubbles: true, relatedTarget: second }));
      expect(menu.open).toBe(true);
      second.dispatchEvent(new FocusEvent("focusout", { bubbles: true, relatedTarget: outside }));
      expect(menu.open).toBe(false);
    }
  });
  // The listing is a grid, so that a row states its selection, and a grid is one Tab stop.
  describe("the listing as a grid", () => {
    const items: Resource[] = ["a", "b", "c"].map((id) => ({
      ...template,
      "@id": id,
      "schema:name": `Template ${id}`,
    }));
    for (const list of [true, false])
      describe(list ? "in list view" : "in grid view", () => {
        async function listed() {
          const f = await render();
          f.componentInstance.grid.set(!list);
          f.componentInstance.rows.set(items);
          f.detectChanges();
          const el = host(f);
          const rows = () => instances(el.querySelectorAll(".explorer-item"), HTMLElement, "row");
          const stops = () => {
            f.detectChanges();
            return rows()
              .filter((row) => row.tabIndex === 0)
              .map((row) => row.dataset["resourceId"]);
          };
          return { f, el, rows, stops };
        }
        it("is a multi-selectable grid whose rows each state their selection", async () => {
          const { f, el, rows } = await listed();
          const table = defined(el.querySelector(".table-scroll table"), "listing table");
          expect(table.getAttribute("role")).toBe("grid");
          expect(table.getAttribute("aria-multiselectable")).toBe("true");
          expect(rows().map((row) => row.getAttribute("role"))).toEqual(["row", "row", "row"]);
          expect(rows().map((row) => row.getAttribute("aria-selected"))).toEqual(["false", "false", "false"]);
          f.componentInstance.setSelection(["a", "c"]);
          f.detectChanges();
          expect(rows().map((row) => row.getAttribute("aria-selected"))).toEqual(["true", "false", "true"]);
          // The state says it, so nothing describes a row as selected.
          expect(rows().some((row) => row.hasAttribute("aria-describedby"))).toBe(false);
          expect(el.querySelector("#explorer-row-selected")).toBeNull();
        });
        it("gives Tab one row, and every other row and its controls none", async () => {
          const { rows, stops } = await listed();
          expect(stops()).toEqual(["a"]);
          expect(rows().map((row) => row.getAttribute("tabindex"))).toEqual(["0", "-1", "-1"]);
          const controls = (row: HTMLElement) =>
            [...row.querySelectorAll("a, button")].map((control) => control.getAttribute("tabindex"));
          const [firstControls, ...others] = rows().map(controls);
          const first = defined(firstControls, "first row controls");
          expect(first.length).toBeGreaterThan(0);
          expect(first.every((tabindex) => tabindex === null)).toBe(true);
          for (const other of others) {
            expect(other).toHaveLength(first.length);
            expect(other.every((tabindex) => tabindex === "-1")).toBe(true);
          }
        });
        it("moves the stop to the row that takes focus, itself or in one of its controls", async () => {
          const { rows, stops } = await listed();
          defined(rows()[1], "second row").dispatchEvent(new FocusEvent("focusin", { bubbles: true }));
          expect(stops()).toEqual(["b"]);
          defined(defined(rows()[2], "third row").querySelector("button"), "third row's button").dispatchEvent(
            new FocusEvent("focusin", { bubbles: true }),
          );
          expect(stops()).toEqual(["c"]);
        });
        it("starts at the first selected row until a row has held focus", async () => {
          const { f, rows, stops } = await listed();
          f.componentInstance.setSelection(["c", "b"]);
          expect(stops()).toEqual(["b"]);
          defined(rows()[0], "first row").dispatchEvent(new FocusEvent("focusin", { bubbles: true }));
          expect(stops()).toEqual(["a"]);
        });
        it("falls back when the row that held focus is no longer listed", async () => {
          const { f, rows, stops } = await listed();
          defined(rows()[2], "third row").dispatchEvent(new FocusEvent("focusin", { bubbles: true }));
          expect(stops()).toEqual(["c"]);
          f.componentInstance.rows.set(items.slice(0, 2));
          expect(stops()).toEqual(["a"]);
          f.componentInstance.rows.set([]);
          expect(stops()).toEqual([]);
        });
      });
  });
  // The toast and its status region react only to a changed notice, so an action that repeats the
  // notice before it has to clear it first.
  describe("a notice that repeats the one before it", () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    beforeEach(() =>
      // jsdom has no clipboard, and replacing navigator wholesale loses its prototype.
      Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true }),
    );
    afterEach(() => {
      vi.useRealTimers();
      Reflect.deleteProperty(navigator, "clipboard");
    });
    async function copied() {
      const f = await render();
      const el = host(f);
      // The status region holds no text until it has been in the page for its delay.
      await new Promise((settled) => setTimeout(settled, 2 * statusRegionDelay));
      vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
      const shown = () => {
        f.detectChanges();
        return {
          toast: el.querySelector(".toast")?.textContent?.trim() ?? null,
          said: defined(el.querySelector("cedar-toast [role=status]"), "status region").textContent,
        };
      };
      const copy = () => f.componentInstance.copyLink("https://workspace.example/a");
      await copy();
      expect(shown()).toEqual({ toast: "Link copied.", said: "Link copied." });
      return { f, shown, copy };
    }
    it("shows the toast again, and says it again, once the toast has gone", async () => {
      const { f, shown, copy } = await copied();
      vi.advanceTimersByTime(6000);
      expect(shown()).toEqual({ toast: null, said: "" });
      expect(f.componentInstance.notice()).toBe("Link copied.");
      await copy();
      // The notice is cleared, and the toast and the region take the change.
      expect(shown()).toEqual({ toast: null, said: "" });
      vi.advanceTimersByTime(statusRegionDelay);
      expect(shown()).toEqual({ toast: "Link copied.", said: "Link copied." });
    });
    it("empties the region before saying it again, and shows the toast for a fresh six seconds", async () => {
      const { shown, copy } = await copied();
      vi.advanceTimersByTime(3000);
      expect(shown().toast).toBe("Link copied.");
      await copy();
      expect(shown()).toEqual({ toast: null, said: "" });
      vi.advanceTimersByTime(statusRegionDelay);
      expect(shown()).toEqual({ toast: "Link copied.", said: "Link copied." });
      // The first toast's six seconds would have ended by now.
      vi.advanceTimersByTime(5900);
      expect(shown().toast).toBe("Link copied.");
      vi.advanceTimersByTime(100);
      expect(shown()).toEqual({ toast: null, said: "" });
    });
    it("shows a different notice at once", async () => {
      const { f, shown } = await copied();
      await f.componentInstance.copyId("template-id");
      expect(shown()).toEqual({ toast: "ID copied.", said: "ID copied." });
    });
    it("sets nothing once the page is gone", async () => {
      const { f, copy } = await copied();
      await copy();
      expect(f.componentInstance.notice()).toBe("");
      f.destroy();
      vi.advanceTimersByTime(statusRegionDelay);
      expect(f.componentInstance.notice()).toBe("");
    });
  });

  describe("header search synchronization", () => {
    it("clears typed header text on navigation and trims whitespace-padded re-submits", async () => {
      const f = await render();
      const navigate = vi.spyOn(TestBed.inject(Router), "navigate").mockResolvedValue(true);
      const el = host(f);
      const input = instance(el.querySelector<HTMLInputElement>('input[name="search"]'), HTMLInputElement, "search input");

      // Typing into the header syncs Workspace.search so clearing it back to "" propagates into the input.
      input.value = "cancer";
      input.dispatchEvent(new Event("input"));
      f.detectChanges();
      expect(f.componentInstance.search).toBe("cancer");

      // Navigating to another folder clears Workspace.search and resets the header input.
      f.componentInstance.search = "";
      f.detectChanges();
      await f.whenStable();
      expect(input.value).toBe("");

      // Submitting a whitespace-padded query updates Workspace.search and the input to the trimmed query.
      input.value = "foo   ";
      input.dispatchEvent(new Event("input"));
      f.detectChanges();
      f.componentInstance.submitSearch("foo   ");
      f.detectChanges();
      await f.whenStable();
      expect(f.componentInstance.search).toBe("foo");
      expect(input.value).toBe("foo");
      expect(navigate).toHaveBeenCalledOnce();
      const [commands, extras] = defined(navigate.mock.calls[0], "navigate call");
      expect(commands).toEqual(["/dashboard"]);
      expect(extras?.queryParams?.["search"]).toBe("foo");
    });

    it("preserves Community Folders viewMode when submitting or clearing a search", async () => {
      const f = await render();
      const workspace = f.componentInstance;
      const navigate = vi.spyOn(TestBed.inject(Router), "navigate").mockResolvedValue(true);
      workspace.params = new URLSearchParams({ sort: "name", viewMode: "view-special-folders" });
      workspace.submitSearch("   ");
      expect(navigate).toHaveBeenLastCalledWith(["/dashboard"], {
        queryParams: { sort: "name", viewMode: "view-special-folders" },
      });
      workspace.submitSearch("cancer");
      expect(navigate).toHaveBeenLastCalledWith(["/dashboard"], {
        queryParams: { sort: "name", viewMode: "view-special-folders", search: "cancer" },
      });
    });
  });
});
