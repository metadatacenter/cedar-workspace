import { TestBed } from "@angular/core/testing";
import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from "vitest";
import { ResourceDialog, publicationSources } from "./resource-dialog";
import { Backend, HttpError } from "./backend.service";
import { Confirmation } from "./confirmation";
import { Resource } from "./resource";
import { useDeploymentDomain } from "./resource-address";
import { provideWorkspaceTranslations } from "./i18n";
import { defined } from "../testing/defined";
import { host } from "../testing/host";
import { instance } from "../testing/instance";
import { jsonObject } from "../testing/json-object";
import { text } from "../testing/text";
/** A request to the server, whose answers these specs vary beyond what a valid answer holds. */
type Request = (
  path: string,
  method?: string,
  body?: unknown,
  etag?: string | null,
) => Promise<{ data: unknown; etag?: string | null }>;
/** A matcher for an identity minted in `collection`, held as `unknown` because Vitest types it `any`. */
const minted = (collection: string): unknown =>
  expect.stringMatching(
    new RegExp(`^https://repo\\.example/${collection}/[0-9a-f-]{36}$`),
  );
const resource: Resource = {
  "@id": "id",
  resourceType: "template",
  "schema:name": "Original",
  currentUserPermissions: { capabilities: ["updateResource"] },
};
describe("Conditional action dialogs", () => {
  let api: {
    snapshot: Mock<(r: Resource) => Promise<{ data: unknown; etag: string | null }>>;
    request: Mock<Request>;
    path: Mock<(r: Resource) => string>;
  };
  afterEach(() => useDeploymentDomain(null));
  beforeEach(() => {
    useDeploymentDomain("example");
    api = {
      snapshot: vi
        .fn<(r: Resource) => Promise<{ data: unknown; etag: string | null }>>()
        .mockResolvedValue({ data: resource, etag: '"read-revision"' }),
      request: vi.fn<Request>(),
      path: vi.fn<(r: Resource) => string>().mockReturnValue("/templates/id"),
    };
    TestBed.configureTestingModule({
      providers: [{ provide: Backend, useValue: api }],
    });
  });
  function dialog(action = "rename") {
    const d = TestBed.runInInjectionContext(() => new ResourceDialog());
    d.action = action;
    d.resource = resource;
    return d;
  }
  it("creates folders without an optional description", async () => {
    const d = dialog("new-folder");
    await d.load();
    d.folder = "parent";
    d.name = " New folder ";
    d.description = "   ";
    await d.submit();
    // The folder is created under an identity minted for it, so a lost reply can be looked up.
    const [path, method, body] = defined(api.request.mock.lastCall, "create");
    expect(body).toEqual({
      "@id": minted("folders"),
      folderId: "parent",
      "schema:name": "New folder",
      "schema:description": "",
    });
    expect([path, method]).toEqual([
      "/folders/" + text(jsonObject(body, "new folder")["@id"], "folder identity").split("/").at(-1),
      "PUT",
    ]);
  });
  it("keeps edits and read-time revision after a conflict", async () => {
    const d = dialog();
    await d.load();
    d.name = "My edited title";
    api.request.mockRejectedValue(new Error("Conflict"));
    const saved = vi.spyOn(d.saved, "emit");
    await d.submit();
    expect(api.request).toHaveBeenCalledWith(
      "/templates/id",
      "PATCH",
      {
        "schema:name": "My edited title",
        "schema:description": "",
      },
      '"read-revision"',
    );
    expect(d.name).toBe("My edited title");
    expect(d.error()).toBe("Conflict");
    expect(saved).not.toHaveBeenCalled();
    expect(api.snapshot).toHaveBeenCalledTimes(1);
  });
  it.each([
    ["omits an ETag", { data: resource, etag: null }],
    ["is of another item", { data: { ...resource, "@id": "https://repo.example.org/templates/other" }, etag: '"other"' }],
  ])("fails closed as it opens when the read %s", async (_name, reply) => {
    api.snapshot.mockResolvedValue(reply);
    const d = dialog();
    await d.load();
    expect(d.error()).toContain("validator");
    await d.submit();
    expect(api.request).not.toHaveBeenCalled();
    expect(d.error()).toContain("validator");
  });
  it.each(["delete", "rename"])(
    "uses content validators for %s",
    async (action) => {
      const d = dialog(action);
      await d.load();
      expect(api.snapshot).toHaveBeenCalledWith(resource, true, expect.any(AbortSignal));
    },
  );
  it.each(["move", "make-open", "make-not-open"])(
    "uses graph validators for %s",
    async (action) => {
      const d = dialog(action);
      await d.load();
      expect(api.snapshot).toHaveBeenCalledWith(resource, false, expect.any(AbortSignal));
    },
  );
  // Inside an open folder a resource stays in OpenView whatever its own flag says,
  // so the confirmation names the folders that keep it there.
  const shared: Resource = {
    "@id": "shared",
    resourceType: "folder",
    "schema:name": "Shared",
    isOpen: true,
  };
  const archive: Resource = {
    "@id": "archive",
    resourceType: "folder",
    "schema:name": "Archive",
    isOpen: true,
  };
  const home: Resource = { "@id": "home", resourceType: "folder", "schema:name": "Home" };
  it.each([
    ["make-not-open", [home], "This item will no longer be available through OpenView."],
    ["make-open", [home], "This item will be available through OpenView."],
    [
      "make-not-open",
      [home, shared],
      "This item stays available through OpenView while the folder “Shared” is open. Disable OpenView on that folder to remove it.",
    ],
    [
      "make-open",
      [home, shared],
      "This item is already available through OpenView because the folder “Shared” is open. Enabling it keeps it available if OpenView is later disabled on that folder.",
    ],
    [
      "make-not-open",
      [archive, shared],
      "This item stays available through OpenView while the folders “Archive”, “Shared” are open. Disable OpenView on those folders to remove it.",
    ],
  ] as const)(
    "confirms %s for a resource below %j by what will happen",
    async (action, above, message) => {
      api.snapshot.mockResolvedValue({
        data: { ...resource, pathInfo: [...above, resource] },
        etag: '"read-revision"',
      });
      const d = dialog(action);
      await d.load();
      expect(d.openViewMessage()).toBe(message);
    },
  );
  it("says only that a folder above keeps it open before its path has been read", () => {
    const d = dialog("make-not-open");
    d.resource = { ...resource, isOpenImplicitly: true };
    expect(d.openViewMessage()).toBe(
      "This item stays available through OpenView while a folder above it is open. Disable OpenView on that folder to remove it.",
    );
  });
  // A folder moved on its own is held to the rule a group of items meets: not into itself and not
  // into any folder below it.
  const moved: Resource = { "@id": "moved", resourceType: "folder", "schema:name": "Moved" };
  const target = (id: string, path: string[], capabilities = ["moveIntoFolder"]): Resource => ({
    "@id": id,
    resourceType: "folder",
    pathInfo: [...path, id].map((p) => ({ "@id": p, resourceType: "folder" as const })),
    currentUserPermissions: { capabilities },
  });
  it.each([
    ["the folder itself", target("moved", ["home"]), false],
    ["a folder inside it", target("child", ["home", "moved"]), false],
    ["a folder two levels inside it", target("grandchild", ["home", "moved", "child"]), false],
    ["an unrelated folder", target("other", ["home"]), true],
    ["a folder that does not accept moves", target("other", ["home"], ["readResource"]), false],
  ] as const)("a single folder may move into %s: %s", (_, destination, allowed) => {
    const d = dialog("move");
    d.resource = moved;
    d.targetResource = destination;
    d.target = destination["@id"];
    expect(d.destinationAllowed).toBe(allowed);
  });
  it("starts a draft at the next patch and refuses a version that does not raise it", async () => {
    const d = dialog("draft");
    d.resource = { ...resource, "pav:version": "1.2.3" };
    api.request.mockResolvedValue({
      data: { resources: [], totalCount: 0, pathInfo: [] },
    });
    await d.load();
    d.target = "home";
    d.targetResource = {
      "@id": "home",
      resourceType: "folder",
      currentUserPermissions: { capabilities: ["copyIntoFolder"] },
    };
    expect(d.destinationAllowed).toBe(true);
    expect(d.version).toEqual([1, 2, 4]);
    expect(d.versionError).toBe("");
    d.version = [1, 2, 3];
    expect(d.versionError).toBe("Use a version later than 1.2.3.");
    api.request.mockClear();
    await d.submit();
    expect(api.request).not.toHaveBeenCalled();
    d.version = [2, 0, 0];
    await d.submit();
    // Shared as the published version is, directly in the chosen folder.
    expect(api.request).toHaveBeenCalledWith(
      "/command/create-draft-artifact",
      "POST",
      {
        "@id": "id",
        newVersion: "2.0.0",
        folderId: "home",
        propagateSharing: true,
        newFolderName: null,
        draftId: minted("templates"),
      },
    );
  });
  it("publishes at the current version or later", async () => {
    const d = dialog("publish");
    d.resource = { ...resource, "pav:version": "0.3.0" };
    await d.load();
    expect(d.version).toEqual([0, 3, 0]);
    expect(d.versionError).toBe("");
    d.version = [0, 2, 9];
    expect(d.versionError).toBe("Use version 0.3.0 or later.");
    d.version = [1, 0, 0];
    await d.submit();
    expect(api.request).toHaveBeenCalledWith(
      "/templates/id/publication",
      "PATCH",
      { newVersion: "1.0.0" },
      '"read-revision"',
    );
  });
  for (const [title, stored] of [
    ["at 0.0.1", "0.0.1"],
    ["whose version cannot be read", undefined],
  ] as const)
    it(`refuses version 0.0.0 for a publication or draft of an artifact ${title}`, async () => {
      for (const action of ["publish", "draft"]) {
        const d = dialog(action);
        d.resource = { ...resource, "pav:version": stored };
        d.version = [0, 0, 0];
        expect(d.versionError).toBe("Use version 0.0.1 or later.");
        api.request.mockClear();
        await d.submit();
        expect(api.request).not.toHaveBeenCalled();
      }
    });
  it("closes Publish and Create Draft after a version change without asking", async () => {
    const asked = vi.spyOn(TestBed.inject(Confirmation), "confirm").mockResolvedValue(false);
    api.request.mockResolvedValue({
      data: { resources: [], totalCount: 0, pathInfo: [] },
    });
    for (const action of ["publish", "draft"]) {
      const d = dialog(action);
      d.resource = { ...resource, "pav:version": "0.3.0" };
      await d.load();
      const closed = vi.fn();
      d.closed.subscribe(closed);
      d.version = [1, 0, 0];
      await d.close();
      expect(closed).toHaveBeenCalledOnce();
    }
    expect(asked).not.toHaveBeenCalled();
    // A rename still asks before discarding a changed name.
    const rename = dialog("rename");
    await rename.load();
    rename.name = "Changed";
    await rename.close();
    expect(asked).toHaveBeenCalledOnce();
  });
  it.each([
    ["new-folder", "ResourceDialog.Create"],
    ["rename", "ResourceActions.Rename"],
    ["copy", "ResourceActions.Copy"],
    ["move", "ResourceActions.Move"],
    ["delete", "ResourceActions.Delete"],
    ["publish", "ResourceActions.Publish"],
    ["renumber", "ResourceActions.RenumberDraft"],
    ["draft", "ResourceActions.CreateDraft"],
    ["make-open", "ResourceActions.MakeOpen"],
    ["make-not-open", "ResourceActions.MakeNotOpen"],
  ])("the button of %s says what it does", (action, label) => {
    const d = dialog(action);
    d.busy.set(false);
    expect(d.submitLabel).toBe(label);
    d.busy.set(true);
    expect(d.submitLabel).toBe("Common.Working");
  });
  it("sends a rename only once the name or the description differs from what is stored", async () => {
    api.request.mockResolvedValue({ data: resource });
    const d = dialog();
    await d.load();
    expect(d.sendable).toBe(false);
    await d.submit();
    expect(api.request).not.toHaveBeenCalled();
    d.name = "Original ";
    expect(d.sendable).toBe(false);
    d.description = "Described";
    expect(d.sendable).toBe(true);
    d.description = "";
    expect(d.sendable).toBe(false);
    d.name = "Changed";
    expect(d.sendable).toBe(true);
    const saved = vi.fn();
    d.saved.subscribe(saved);
    await d.submit();
    expect(saved).toHaveBeenCalledExactlyOnceWith({ id: "id", name: "Changed" });
  });
  it.each(["nodeAlreadyPresent", "uniqueConstraintCollision"])(
    "keeps a new folder ready to send under another name when the name is taken (%s)",
    async (code) => {
      const d = dialog("new-folder");
      await d.load();
      d.name = "Reports";
      api.request.mockRejectedValueOnce(new HttpError(409, "Server words", code));
      await d.submit();
      expect(d.nameError).toBe("This folder already contains an item named “Reports”. Enter another name.");
      expect(d.error()).toBe("");
      expect(d.reloadRequired()).toBe(false);
      expect(d.inspectionRequired()).toBe(false);
      d.name = "Reports 2";
      expect(d.nameError).toBe("");
      expect(d.sendable).toBe(true);
    },
  );
  it("still settles a folder whose identity an earlier attempt took", async () => {
    const d = dialog("new-folder");
    await d.load();
    d.name = "Reports";
    api.request.mockRejectedValueOnce(new HttpError(409, "Server words", "resourceAlreadyExists"));
    await d.submit();
    expect(d.nameError).toBe("");
    expect(d.inspectionRequired()).toBe(true);
  });
  it("blocks duplicate submissions while a write is pending", async () => {
    const d = dialog();
    await d.load();
    d.name = "Changed";
    api.request.mockReturnValue(new Promise(() => {}));
    void d.submit();
    void d.submit();
    expect(api.request).toHaveBeenCalledTimes(1);
  });
  it("keeps the displayed destination and permissions together when navigation fails", async () => {
    const d = dialog("copy");
    const current: Resource = {
      "@id": "home",
      resourceType: "folder",
      "schema:name": "Home",
      currentUserPermissions: { capabilities: ["copyIntoFolder"] },
    };
    d.target = "home";
    d.targetResource = current;
    d.path.set([current]);
    api.request
      .mockResolvedValueOnce({
        data: { resources: [], totalCount: 0, pathInfo: [] },
      })
      .mockRejectedValueOnce(new Error("Folder is unavailable"));
    await d.browse("other", 0, "-name");
    expect(d.target).toBe("home");
    expect(d.targetResource).toBe(current);
    expect(d.path()).toEqual([current]);
    expect(d.folderSort).toBe("name");
    expect(d.error()).toBe("Folder is unavailable");
    expect(d.busy()).toBe(false);
  });
});

describe("the Retry control of an action whose outcome is unknown", () => {
  const original = Object.getOwnPropertyDescriptor(
    HTMLDialogElement.prototype,
    "showModal",
  );
  beforeEach(() => {
    useDeploymentDomain("example");
    Object.defineProperty(HTMLDialogElement.prototype, "showModal", {
      configurable: true,
      value: function (this: HTMLDialogElement) {
        this.open = true;
      },
    });
  });
  afterEach(() => {
    useDeploymentDomain(null);
    sessionStorage.clear();
    if (original)
      Object.defineProperty(HTMLDialogElement.prototype, "showModal", original);
    else Reflect.deleteProperty(HTMLDialogElement.prototype, "showModal");
  });
  async function openNewFolder() {
    const request = vi.fn<Request>();
    TestBed.configureTestingModule({
      providers: [
        {
          provide: Backend,
          useValue: {
            path: Backend.prototype.path,
            request,
            snapshot: vi.fn().mockResolvedValue({ data: resource, etag: '"1"' }),
            config: { resourceRestAPI: "https://resource.example" },
            userId: "owner",
          },
        },
      ],
    });
    const fixture = TestBed.createComponent(ResourceDialog);
    fixture.componentRef.setInput("action", "new-folder");
    fixture.componentRef.setInput("folder", "home");
    fixture.detectChanges();
    await vi.waitFor(() =>
      expect(fixture.componentInstance.preparing()).toBe(false),
    );
    fixture.detectChanges();
    const page = host(fixture);
    const retry = () =>
      [...page.querySelectorAll("button")].filter(
        (button) => button.textContent?.trim() === "Retry",
      );
    const submit = () =>
      instance(page.querySelector("button[type=submit]"), HTMLButtonElement, "submit button");
    return { request, fixture, page, retry, submit };
  }
  it("appears only while a new folder's outcome is unknown, and the status names it", async () => {
    const { request, fixture, page, retry, submit } = await openNewFolder();
    expect(retry()).toHaveLength(0);
    expect(page.textContent).not.toContain("Use Retry");
    fixture.componentInstance.name = "Results";
    request.mockRejectedValueOnce(new HttpError(0, "No reply"));
    await fixture.componentInstance.submit();
    fixture.detectChanges();
    expect(retry()).toHaveLength(1);
    expect(page.textContent).toContain(
      "This operation may already have completed. Use Retry to check its result before trying again.",
    );
    expect(submit().disabled).toBe(true);
    const [, , body] = defined(request.mock.lastCall, "create");
    request.mockRejectedValueOnce(new HttpError(404, "Not found"));
    defined(retry()[0], "Retry control").click();
    await vi.waitFor(() => {
      fixture.detectChanges();
      expect(retry()).toHaveLength(0);
    });
    expect(request.mock.lastCall?.[0]).toBe(
      "/folders/" + text(jsonObject(body, "new folder")["@id"], "folder identity").split("/").at(-1),
    );
    expect(page.textContent).not.toContain("Use Retry");
    expect(submit().disabled).toBe(false);
    fixture.destroy();
  });
  it("says so while the browser cannot keep the record of an action whose outcome is unknown", async () => {
    const { request, fixture, page, retry } = await openNewFolder();
    const warning =
      "The browser could not keep a record of this action. Keep this dialog open until the action is complete.";
    const setItem = vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new DOMException("The quota has been exceeded.", "QuotaExceededError");
    });
    fixture.componentInstance.name = "Results";
    request.mockRejectedValueOnce(new HttpError(0, "No reply"));
    try {
      await fixture.componentInstance.submit();
    } finally {
      setItem.mockRestore();
    }
    fixture.detectChanges();
    expect(retry()).toHaveLength(1);
    expect([...page.querySelectorAll("[role=alert]")].map((alert) => alert.textContent?.trim())).toContain(
      warning,
    );
    // The lookup finds nothing, and the browser keeps the record it now writes.
    request.mockRejectedValueOnce(new HttpError(404, "Not found"));
    defined(retry()[0], "Retry control").click();
    await vi.waitFor(() => {
      fixture.detectChanges();
      expect(retry()).toHaveLength(0);
    });
    expect(page.textContent).not.toContain(warning);
    expect(sessionStorage.length).toBe(1);
    fixture.destroy();
  });
  it("sends the copy's identity with Copy", async () => {
    const request = vi.fn<Request>().mockResolvedValue({
      data: { resources: [], totalCount: 0, pathInfo: [] },
    });
    TestBed.configureTestingModule({
      providers: [{ provide: Backend, useValue: { request, path: Backend.prototype.path } }],
    });
    const d = TestBed.runInInjectionContext(() => new ResourceDialog());
    d.action = "copy";
    d.resource = resource;
    d.folder = "home";
    await d.load();
    d.targetResource = {
      "@id": "home",
      resourceType: "folder",
      currentUserPermissions: { capabilities: ["copyIntoFolder"] },
    };
    await d.submit();
    expect(request).toHaveBeenLastCalledWith(
      "/command/copy-artifact-to-folder",
      "POST",
      {
        "@id": "id",
        targetFolderId: "home",
        nameTemplate: "Original (copy)",
        copyId: minted("templates"),
      },
    );
  });
});

// No identity can be minted while the deployment's base is unknown, so the server mints one
// and an unknown outcome offers no lookup.
describe("a dialog action while the deployment's base is unknown", () => {
  const original = Object.getOwnPropertyDescriptor(
    HTMLDialogElement.prototype,
    "showModal",
  );
  beforeEach(() => {
    useDeploymentDomain(null);
    Object.defineProperty(HTMLDialogElement.prototype, "showModal", {
      configurable: true,
      value: function (this: HTMLDialogElement) {
        this.open = true;
      },
    });
  });
  afterEach(() => {
    sessionStorage.clear();
    if (original)
      Object.defineProperty(HTMLDialogElement.prototype, "showModal", original);
    else Reflect.deleteProperty(HTMLDialogElement.prototype, "showModal");
  });
  it("creates a folder by POST and offers no Retry for an unknown outcome", async () => {
    const request = vi.fn<Request>().mockRejectedValue(new HttpError(0, "No reply"));
    TestBed.configureTestingModule({
      providers: [
        {
          provide: Backend,
          useValue: {
            path: Backend.prototype.path,
            request,
            snapshot: vi.fn().mockResolvedValue({ data: resource, etag: '"1"' }),
            config: { resourceRestAPI: "https://resource.example" },
            userId: "owner",
          },
        },
      ],
    });
    const fixture = TestBed.createComponent(ResourceDialog);
    fixture.componentRef.setInput("action", "new-folder");
    fixture.componentRef.setInput("folder", "home");
    fixture.detectChanges();
    await vi.waitFor(() =>
      expect(fixture.componentInstance.preparing()).toBe(false),
    );
    fixture.componentInstance.name = "Results";
    await fixture.componentInstance.submit();
    fixture.detectChanges();
    expect(request).toHaveBeenCalledWith("/folders", "POST", {
      folderId: "home",
      "schema:name": "Results",
      "schema:description": "",
    });
    const page = host(fixture);
    expect(fixture.componentInstance.inspectionRequired()).toBe(true);
    expect(fixture.componentInstance.settles).toBe(false);
    expect(
      [...page.querySelectorAll("button")].filter(
        (button) => button.textContent?.trim() === "Retry",
      ),
    ).toHaveLength(0);
    expect(page.textContent).toContain(
      "This operation may already have completed. Close this dialog and refresh Workspace to check the result before trying again.",
    );
    expect(sessionStorage.length).toBe(0);
    fixture.destroy();
  });
  it.each(["copy", "draft"])("sends %s without an identity", async (action) => {
    const request = vi.fn<Request>().mockResolvedValue({
      data: { resources: [], totalCount: 0, pathInfo: [] },
    });
    TestBed.configureTestingModule({
      providers: [{ provide: Backend, useValue: { request, path: Backend.prototype.path } }],
    });
    const d = TestBed.runInInjectionContext(() => new ResourceDialog());
    d.action = action;
    d.resource = { ...resource, "pav:version": "1.0.0" };
    d.folder = "home";
    await d.load();
    d.targetResource = {
      "@id": "home",
      resourceType: "folder",
      currentUserPermissions: { capabilities: ["copyIntoFolder"] },
    };
    await d.submit();
    const body = jsonObject(request.mock.lastCall?.[2], "command");
    expect(body).not.toHaveProperty("copyId");
    expect(body).not.toHaveProperty("draftId");
    expect(body["@id"]).toBe("id");
  });
});

// The Publish and Create Draft dialogs are offered only to an artifact's owner, but a listing read before
// an ownership transfer can still offer them. The server refuses anyone else with a 403 under its own key.
// Nothing happened, so the dialog says why, offers no Retry, does not speak of an outcome to check and keeps
// OK available. Any other 403 still leaves the outcome to be checked, and a refusal for a reason in the
// artifact is a 400, as before.
describe("Publish and Create Draft refused by the server", () => {
  const original = Object.getOwnPropertyDescriptor(
    HTMLDialogElement.prototype,
    "showModal",
  );
  beforeEach(() => {
    useDeploymentDomain("example");
    Object.defineProperty(HTMLDialogElement.prototype, "showModal", {
      configurable: true,
      value: function (this: HTMLDialogElement) {
        this.open = true;
      },
    });
  });
  afterEach(() => {
    useDeploymentDomain(null);
    sessionStorage.clear();
    if (original)
      Object.defineProperty(HTMLDialogElement.prototype, "showModal", original);
    else Reflect.deleteProperty(HTMLDialogElement.prototype, "showModal");
  });
  const home: Resource = {
    "@id": "home",
    resourceType: "folder",
    "schema:name": "Home",
    currentUserPermissions: { capabilities: ["copyIntoFolder"] },
  };
  async function open(action: string, language: "en" | "hu" = "en") {
    const request = vi.fn(async (path: string) => {
      if (path.includes("/contents"))
        return { data: { resources: [], totalCount: 0, pathInfo: [home] } };
      if (path === "/folders/home") return { data: home };
      throw new Error("Unexpected request " + path);
    });
    TestBed.configureTestingModule({
      providers: [
        ...provideWorkspaceTranslations(language),
        {
          provide: Backend,
          useValue: {
            path: Backend.prototype.path,
            request,
            snapshot: vi.fn().mockResolvedValue({ data: resource, etag: '"1"' }),
            config: { resourceRestAPI: "https://resource.example" },
            userId: "owner",
          },
        },
      ],
    });
    const fixture = TestBed.createComponent(ResourceDialog);
    fixture.componentRef.setInput("action", action);
    fixture.componentRef.setInput("resource", {
      ...resource,
      "pav:version": "1.0.0",
      "bibo:status": action === "draft" ? "bibo:published" : "bibo:draft",
    });
    fixture.componentRef.setInput("folder", "home");
    fixture.detectChanges();
    await vi.waitFor(() =>
      expect(fixture.componentInstance.preparing()).toBe(false),
    );
    fixture.detectChanges();
    const page = host(fixture);
    return {
      fixture,
      request,
      alert: () => page.querySelector(".alert")?.textContent?.trim() ?? "",
      retry: () =>
        [...page.querySelectorAll("button")].filter(
          (button) => button.textContent?.trim() === "Retry",
        ),
      submit: () => instance(page.querySelector("button[type=submit]"), HTMLButtonElement, "submit button"),
      text: () => page.textContent ?? "",
    };
  }
  const refused = (status: number, code?: string) =>
    new HttpError(status, `Request failed (${status}).`, code);
  for (const [action, message] of [
    ["publish", "Only the owner of this artifact can publish it."],
    ["draft", "Only the owner of this artifact can create a draft of it."],
  ]) {
    it(`${action}: refused to anyone but the owner says so, with no Retry and nothing kept`, async () => {
      const d = await open(defined(action, "action"));
      expect(d.submit().disabled).toBe(false);
      d.request.mockRejectedValueOnce(refused(403, "versioningOnlyByOwner"));
      await d.fixture.componentInstance.submit();
      d.fixture.detectChanges();
      expect(d.alert()).toBe(message);
      expect(d.retry()).toHaveLength(0);
      expect(d.text()).not.toContain("This operation may already have completed");
      expect(d.text()).not.toContain("Request failed");
      expect(d.submit().disabled).toBe(false);
      expect(sessionStorage.length).toBe(0);
      d.fixture.destroy();
    });
    for (const code of [undefined, "noWriteAccessToFolder"])
      it(`${action}: a 403 ${code ? `under ${code}` : "without a key"} still offers Retry to check the outcome`, async () => {
        const d = await open(defined(action, "action"));
        d.request.mockRejectedValueOnce(refused(403, code));
        await d.fixture.componentInstance.submit();
        d.fixture.detectChanges();
        expect(d.alert()).toBe("Request failed (403).");
        expect(d.retry()).toHaveLength(1);
        expect(d.text()).toContain(
          "This operation may already have completed. Use Retry to check its result before trying again.",
        );
        expect(d.submit().disabled).toBe(true);
        expect(sessionStorage.length).toBe(1);
        d.fixture.destroy();
      });
    for (const code of ["publishOnlyDraft", "createDraftOnlyFromPublished", "versioningOnlyOnLatest", "nonVersionedArtifactType"])
      it(`${action}: a 400 under ${code} is still a plain refusal`, async () => {
        const d = await open(defined(action, "action"));
        d.request.mockRejectedValueOnce(refused(400, code));
        await d.fixture.componentInstance.submit();
        d.fixture.detectChanges();
        expect(d.alert()).toBe("Request failed (400).");
        expect(d.retry()).toHaveLength(0);
        expect(d.text()).not.toContain("This operation may already have completed");
        expect(d.submit().disabled).toBe(false);
        d.fixture.destroy();
      });
  }
  for (const [action, message] of [
    ["publish", "Ezt az erőforrást csak a tulajdonosa teheti közzé."],
    ["draft", "Ebből az erőforrásból csak a tulajdonosa hozhat létre vázlatot."],
  ])
    it(`${action}: refused to anyone but the owner says so in Hungarian`, async () => {
      const d = await open(defined(action, "action"), "hu");
      d.request.mockRejectedValueOnce(refused(403, "versioningOnlyByOwner"));
      await d.fixture.componentInstance.submit();
      d.fixture.detectChanges();
      expect(d.alert()).toBe(message);
      d.fixture.destroy();
    });
});

describe("Unversioned publication notices", () => {
  it("identifies each affected source once in repeated fields and composed rules", () => {
    const source = {
      sourceSystem: "bioportal-current",
      sourceAcronym: "HHEARVS",
    };
    expect(
      publicationSources({
        properties: {
          a: {
            items: { _valueConstraints: { branches: [{ acronym: "GAZ" }] } },
          },
          b: {
            _valueConstraints: {
              values: [{ of: [source] }],
              exclude: [{ resolved: { values: [source] } }],
            },
          },
        },
      }),
    ).toEqual(["GAZ", "HHEARVS"]);
    expect(publicationSources({
      _valueConstraints: { branches: [{ acronym: "GAZ" }], values: [source] },
    }, true)).toEqual(["HHEARVS"]);
  });
  it("does not warn for pins, unrelated providers or ordinary sources", () => {
    expect(
      publicationSources({
        _valueConstraints: {
          ontologies: [
            { acronym: "GAZ", version: { id: "old" } },
            { acronym: "HHEARVS", sourceSystem: "other" },
            { acronym: "CL" },
          ],
        },
      }),
    ).toEqual([]);
  });
});
