import { TestBed } from "@angular/core/testing";
import { By } from "@angular/platform-browser";
import { afterEach, describe, it, expect, vi } from "vitest";
import { Backend, HttpError } from "./backend.service";
import { FolderDeletionDialog, DeletionPlan } from "./folder-deletion-dialog";
import { provideWorkspaceTranslations } from "./i18n";
import en from "../assets/i18n/en.json";
import hu from "../assets/i18n/hu.json";
import { defined } from "../testing/defined";
import { testConfig } from "../testing/config";
import { dialogRef } from "../testing/dialog";
import { host as hostEl } from "../testing/host";
import type { Resource } from "./resource";
import { resource, workspaceRig } from "./testing/workspace-fixture";

const translations = { en, hu } as const;

const counts = {
  folder: 0,
  template: 0,
  element: 0,
  field: 0,
  instance: 0,
  "value-constraint": 0,
};
const plan: DeletionPlan = {
  token: "a".repeat(64),
  allowed: true,
  counts: { ...counts, folder: 1, instance: 4 },
  items: Array.from({ length: 5 }, (_, i) => ({
    id: i ? `instance-${i}` : "folder",
    name: "Item",
    type: i ? ("instance" as const) : ("folder" as const),
    parentId: i ? "folder" : null,
    depth: i ? 1 : 0,
    deletable: true,
    protectedFolder: false,
    instancesInside: 0,
    instancesOutside: 0,
    instancesOutsideRestricted: 0,
    accessibleOutsideInstances: [],
  })),
  restrictedItems: 0,
  protectedFolders: 0,
  templatesWithInstances: 0,
  templatesWithOutsideInstances: 0,
  instancesOutside: 0,
  instancesOutsideRestricted: 0,
};
function setup(language: "en" | "hu") {
  const request = vi.fn();
  TestBed.configureTestingModule({
    providers: [
      ...provideWorkspaceTranslations(language),
      {
        provide: Backend,
        useValue: { request, path: () => "/folders/folder" },
      },
    ],
  });
  const host = TestBed.runInInjectionContext(() => new FolderDeletionDialog());
  host.resource = { "@id": "folder", resourceType: "folder" };
  return { host, request };
}
/** The shared error body the resource server answers a refusal with. */
const cedarError = (
  statusCode: number,
  status: string,
  fields: Record<string, unknown> = {},
) => ({
  status,
  statusCode,
  errorKey: null,
  errorReasonKey: null,
  errorType: null,
  message: null,
  parameters: {},
  objects: {},
  entities: {},
  suggestedAction: "none",
  operation: null,
  errorId: null,
  ...fields,
});
const notOwner = cedarError(403, "FORBIDDEN", {
  errorKey: "folderCanNotBeDeleted",
  message: "Only the owner of this folder can delete it and its contents.",
});
const protectedFolder = (reason: string) =>
  cedarError(400, "BAD_REQUEST", {
    errorKey: "folderCanNotBeDeleted",
    errorReasonKey: reason,
    message: "Home and system folders cannot be deleted.",
  });
const refusedOutcome = (status: "changed" | "blocked") => {
  const outcome = {
    status,
    deleted: { ...counts },
    remaining: 5,
    message:
      status === "changed"
        ? "The folder changed. Review a new inventory before deleting."
        : "The folder cannot be deleted. Review the blockers.",
    code:
      status === "changed" ? "FOLDER_DELETE_CHANGED" : "FOLDER_DELETE_BLOCKED",
  };
  return cedarError(409, "CONFLICT", {
    errorKey: status === "blocked" ? "folderCanNotBeDeleted" : null,
    message: outcome.message,
    objects: { outcome },
  });
};
/** The error a real Backend raises for an answer, so each case reads the body the server sends. */
async function answer(status: number, body: unknown): Promise<HttpError> {
  const api = TestBed.runInInjectionContext(() => new Backend());
  api.config = testConfig({
    resourceRestAPI: "https://resource.example",
    userRestAPI: "https://user.example",
    groupRestAPI: "https://group.example",
  });
  Object.assign(api, {
    auth: {
      refreshToken: (_seconds: number, ok: () => void) => ok(),
      getToken: () => "test-token",
    },
  });
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => new Response(JSON.stringify(body), { status })),
  );
  const error = await api.request("/folders/folder/deletion").then(
    () => undefined,
    (e: unknown) => e,
  );
  vi.unstubAllGlobals();
  if (!(error instanceof HttpError))
    throw new Error(`${status} was not refused`);
  return error;
}
type Message = keyof (typeof translations)["en"]["FolderDeletion"];
/** Every answer an inventory can be refused with, and what the dialog says to it. */
const inventoryRefusals: [string, number, unknown, Message][] = [
  ["a home folder", 400, protectedFolder("userHomeFolder"), "ProtectedRoot"],
  ["a system folder", 400, protectedFolder("systemFolder"), "ProtectedRoot"],
  ["a caller who is not the owner", 403, notOwner, "NotOwner"],
  [
    "a caller who cannot read the folder",
    403,
    cedarError(403, "FORBIDDEN", { errorKey: "noReadAccessToFolder" }),
    "AccessDenied",
  ],
  [
    "a caller without the folder deletion permission",
    403,
    cedarError(403, "FORBIDDEN", { errorKey: "permissionNotOwned" }),
    "AccessDenied",
  ],
  ["an ended session", 401, cedarError(401, "UNAUTHORIZED"), "SessionExpired"],
  [
    "a folder that does not exist",
    404,
    cedarError(404, "NOT_FOUND", { errorKey: "folderNotFound" }),
    "Missing",
  ],
  [
    "an unacceptable response type",
    406,
    cedarError(406, "NOT_ACCEPTABLE"),
    "InventoryUnavailable",
  ],
  [
    "a folder that could not be fully checked",
    409,
    cedarError(409, "CONFLICT", {
      message:
        "The complete inventory could not be checked. Refresh and try again.",
    }),
    "InventoryUnavailable",
  ],
  [
    "a request rate over the limit",
    429,
    cedarError(429, "TOO_MANY_REQUESTS", { errorKey: "rateLimitExceeded" }),
    "InventoryUnavailable",
  ],
  [
    "an internal error",
    500,
    cedarError(500, "INTERNAL_SERVER_ERROR"),
    "InventoryUnavailable",
  ],
  [
    "an unavailable artifact server",
    503,
    cedarError(503, "SERVICE_UNAVAILABLE"),
    "InventoryUnavailable",
  ],
];
/** Every answer a confirmation can be refused with, and what the dialog says to it. */
const confirmationRefusals: [string, number, unknown, Message][] = [
  [
    "a token in no inventory's form",
    400,
    cedarError(400, "BAD_REQUEST", {
      errorKey: "invalidInput",
      message: "A current deletion inventory token is required.",
    }),
    "Changed",
  ],
  [
    "a body that holds more than a token",
    400,
    cedarError(400, "BAD_REQUEST", { errorKey: "malformedJsonRequestBody" }),
    "Changed",
  ],
  ["a home folder", 400, protectedFolder("userHomeFolder"), "ProtectedRoot"],
  ["a caller who is not the owner", 403, notOwner, "NotOwner"],
  [
    "a caller who cannot read the folder",
    403,
    cedarError(403, "FORBIDDEN", { errorKey: "noReadAccessToFolder" }),
    "AccessDenied",
  ],
  ["an ended session", 401, cedarError(401, "UNAUTHORIZED"), "SessionExpired"],
  [
    "a folder that no longer exists",
    404,
    cedarError(404, "NOT_FOUND", { errorKey: "folderNotFound" }),
    "Missing",
  ],
  [
    "an unacceptable response type",
    406,
    cedarError(406, "NOT_ACCEPTABLE"),
    "Uncertain",
  ],
  ["a folder that changed", 409, refusedOutcome("changed"), "Changed"],
  ["a blocked folder", 409, refusedOutcome("blocked"), "Refused"],
  [
    "an outcome whose code is unknown",
    409,
    cedarError(409, "CONFLICT", {
      objects: {
        outcome: {
          status: "changed",
          deleted: { ...counts },
          remaining: 5,
          code: "FOLDER_DELETE_FUTURE",
        },
      },
    }),
    "Changed",
  ],
  [
    "an inventory that could not be repeated in full",
    409,
    cedarError(409, "CONFLICT", {
      message:
        "The complete inventory could not be checked. Refresh and try again.",
    }),
    "InventoryUnavailable",
  ],
  [
    "a body that is not JSON",
    415,
    cedarError(415, "UNSUPPORTED_MEDIA_TYPE"),
    "Uncertain",
  ],
  [
    "a request rate over the limit",
    429,
    cedarError(429, "TOO_MANY_REQUESTS", { errorKey: "rateLimitExceeded" }),
    "Uncertain",
  ],
  [
    "an internal error",
    500,
    cedarError(500, "INTERNAL_SERVER_ERROR"),
    "Uncertain",
  ],
  [
    "an unavailable artifact server",
    503,
    cedarError(503, "SERVICE_UNAVAILABLE"),
    "Uncertain",
  ],
];
for (const language of ["en", "hu"] as const) {
  describe(`Folder deletion messages in ${language}`, () => {
    for (const [refusal, status, body, message] of inventoryRefusals)
      it(`says what refused the inventory of ${refusal} (${status})`, async () => {
        const { host, request } = setup(language);
        request.mockRejectedValue(await answer(status, body));
        await host.load();
        expect(host.error()).toBe(
          translations[language].FolderDeletion[message],
        );
        expect(host.plan()).toBeNull();
        expect(host.busy()).toBe(false);
        await host.confirm();
        expect(request).toHaveBeenCalledTimes(1);
      });
    for (const [refusal, status, body, message] of confirmationRefusals)
      it(`says what refused the confirmation of ${refusal} (${status})`, async () => {
        const { host, request } = setup(language);
        const changed = vi.fn();
        host.changed.subscribe(changed);
        host.plan.set(plan);
        request.mockRejectedValue(await answer(status, body));
        await host.confirm();
        expect(host.error()).toBe(
          translations[language].FolderDeletion[message],
        );
        expect(host.plan()).toBeNull();
        expect(host.outcome()).toBeNull();
        expect(host.deleting()).toBe(false);
        expect(changed).toHaveBeenCalledOnce();
        await host.confirm();
        expect(request).toHaveBeenCalledTimes(1);
      });
    it("names the folder whose inventory a selection could not obtain", async () => {
      const { host, request } = setup(language);
      host.resources = [
        { "@id": "folder", resourceType: "folder", "schema:name": "Projects" },
      ];
      request.mockRejectedValue(await answer(403, notOwner));
      await host.load();
      expect(host.error()).toBe(
        "Projects: " + translations[language].FolderDeletion.NotOwner,
      );
      expect(host.plan()).toBeNull();
    });
    it("uses localised fallbacks for unknown and network errors", async () => {
      const { host, request } = setup(language);
      request.mockRejectedValue(new Error("Failed to fetch"));
      await host.load();
      expect(host.error()).toBe(
        translations[language].FolderDeletion.InventoryUnavailable,
      );
      host.plan.set(plan);
      request.mockRejectedValue(
        new HttpError(500, "Private diagnostic", "FUTURE_CODE"),
      );
      await host.confirm();
      expect(host.error()).toBe(
        translations[language].FolderDeletion.Uncertain,
      );
    });
    it("localises partial completion while preserving confirmed counts", async () => {
      const { host, request } = setup(language);
      host.plan.set(plan);
      request.mockResolvedValue({
        data: {
          status: "stopped",
          deleted: { ...counts, instance: 2 },
          remaining: 3,
          code: "FOLDER_DELETE_CLEANUP_PENDING",
          message: "Untranslated server text",
        },
      });
      await host.confirm();
      const outcome = defined(host.outcome(), "deletion outcome");
      expect(outcome.deleted.instance).toBe(2);
      expect(host.outcomeMessage(outcome)).toBe(
        translations[language].FolderDeletion.CleanupPending,
      );
      // The alert already says that the deletion stopped, so no reason repeats it.
      for (const code of [undefined, "FOLDER_DELETE_STOPPED", "constructor"])
        expect(host.outcomeMessage({ ...outcome, code })).toBe("");
    });
  });
}

it("closes a completed deletion without rendering a stopped outcome", async () => {
  const { host, request } = setup("en");
  const close = vi.fn();
  host.dialog = dialogRef(close);
  host.plan.set(plan);
  request.mockResolvedValue({
    data: { status: "completed", deleted: plan.counts, remaining: 0 },
  });
  const saved = vi.fn(() => {
    expect(close).toHaveBeenCalledOnce();
    expect(host.outcome()).toBeNull();
    expect(host.plan()).toBe(plan);
  });
  host.saved.subscribe(saved);
  await host.confirm();
  expect(saved).toHaveBeenCalledExactlyOnceWith([
    "folder",
    "folder",
    "instance-1",
    "instance-2",
    "instance-3",
    "instance-4",
  ]);
});

// A row's check states its number of outside instances only when that is what it reports.
for (const language of ["en", "hu"] as const)
  it(`states each item's deletion check in words, whatever its outside instances (${language})`, () => {
    const { host } = setup(language);
    const words = translations[language].FolderDeletion;
    const item = { ...defined(plan.items[1], "second item"), type: "template" as const };
    for (const outside of [0, 1, 2]) {
      expect(host.check({ ...item, deletable: false, instancesOutside: outside })).toBe(words.NoPermission);
      expect(host.check({ ...item, protectedFolder: true, instancesOutside: outside })).toBe(words.ProtectedItem);
    }
    expect(host.check(item)).toBe(words.Eligible);
    expect(host.check({ ...item, instancesOutside: 1 })).toBe(words.ExternalCountOne.replace("{{count}}", "1"));
    expect(host.check({ ...item, instancesOutside: 2 })).toBe(words.ExternalCount.replace("{{count}}", "2"));
    expect(
      host.check({ ...item, instancesOutside: 1, instancesOutsideRestricted: 1 }),
    ).toBe(words.ExternalCountAllRestrictedOne.replace("{{count}}", "1"));
    expect(
      host.check({ ...item, instancesOutside: 3, instancesOutsideRestricted: 3 }),
    ).toBe(words.ExternalCountAllRestricted.replace("{{count}}", "3"));
    expect(
      host.check({ ...item, instancesOutside: 3, instancesOutsideRestricted: 1 }),
    ).toBe(
      words.ExternalCountMixed.replace("{{count}}", "3").replace("{{restricted}}", "1"),
    );
  });

describe("outside instance visibility messaging and groups", () => {
  for (const language of ["en", "hu"] as const) {
    it(`selects accessible, all-restricted, and mixed alert copy (${language})`, () => {
      const { host } = setup(language);
      const words = translations[language].FolderDeletion;
      const base: DeletionPlan = {
        ...plan,
        allowed: false,
        templatesWithInstances: 1,
        templatesWithOutsideInstances: 1,
        instancesOutside: 1,
        instancesOutsideRestricted: 1,
      };
      expect(host.outsideBlockerMessage(base)).toBe(
        words.OutsideAllRestrictedOne
          .replace("{{templates}}", "1")
          .replace("{{instances}}", "1"),
      );
      expect(
        host.outsideBlockerMessage({
          ...base,
          instancesOutside: 3,
          instancesOutsideRestricted: 1,
        }),
      ).toBe(
        words.OutsideMixed
          .replace("{{templates}}", "1")
          .replace("{{instances}}", "3")
          .replace("{{restricted}}", "1"),
      );
      expect(
        host.outsideBlockerMessage({
          ...base,
          instancesOutside: 2,
          instancesOutsideRestricted: 0,
        }),
      ).toBe(
        words.Outside
          .replace("{{templates}}", "1")
          .replace("{{instances}}", "2"),
      );
    });
  }

  it("builds clickable outside instance groups and respects unreadable parent folders", () => {
    const request = vi.fn();
    TestBed.configureTestingModule({
      providers: [
        ...provideWorkspaceTranslations("en"),
        {
          provide: Backend,
          useValue: {
            request,
            path: () => "/folders/folder",
            config: testConfig({
              workspaceFrontend: "https://cedar.example",
              templateDesignerFrontend: "https://cedar.example",
            }),
          },
        },
      ],
    });
    const host = TestBed.runInInjectionContext(() => new FolderDeletionDialog());
    host.resource = { "@id": "folder", resourceType: "folder" };
    host.plan.set({
      ...plan,
      allowed: false,
      counts: { ...counts, folder: 1, template: 1 },
      items: [
        defined(plan.items[0], "root"),
        {
          id: "https://repo.example/templates/t1",
          name: "Shared template",
          type: "template",
          parentId: "folder",
          depth: 1,
          deletable: true,
          protectedFolder: false,
          instancesInside: 0,
          instancesOutside: 4,
          instancesOutsideRestricted: 1,
          accessibleOutsideInstances: [
            {
              id: "https://repo.example/template-instances/i1",
              name: "Own metadata",
              parentId: "https://repo.example/folders/f1",
              parentName: "Other folder",
            },
            {
              id: "https://repo.example/template-instances/i2",
              name: "",
              parentId: null,
              parentName: null,
            },
          ],
        },
      ],
      templatesWithInstances: 1,
      templatesWithOutsideInstances: 1,
      instancesOutside: 4,
      instancesOutsideRestricted: 1,
    });
    const groups = host.outsideInstanceGroups();
    expect(groups).toHaveLength(1);
    const group = defined(groups[0], "group");
    expect(group.templateName).toBe("Shared template");
    expect(group.templateHref).toContain("/templates/edit/");
    expect(group.templateParentName).toBe("Item");
    expect(group.accessibleTotal).toBe(3);
    expect(group.restricted).toBe(1);
    expect(group.truncated).toBe(true);
    expect(group.instances[0]?.name).toBe("Own metadata");
    expect(group.instances[0]?.href).toContain("/instances/edit/");
    expect(group.instances[0]?.folderHref).toContain("/dashboard?folderId=");
    expect(group.instances[0]?.parentName).toBe("Other folder");
    expect(group.instances[1]?.name).toBe(en.Common.Untitled);
    expect(group.instances[1]?.folderHref).toBeNull();
    expect(group.instances[1]?.parentName).toBeNull();
  });
});

// A refusal is the server's answer that it deleted nothing of that item, so the dialog says which item
// and why. Only an unknown outcome may have deleted what the counts do not show.
describe("a selection's deletion stopped by one item", () => {
  const record: Resource = { "@id": "record", resourceType: "instance", "schema:name": "Record" };
  const projects: Resource = { "@id": "folder", resourceType: "folder", "schema:name": "Projects" };
  // The failure is made once the test module is set up, since an answer from the server needs it.
  // The later item is an instance unless the test gives another; a selection with a folder has an
  // inventory, and one of items alone has none.
  async function stop(
    root: Resource,
    failure: () => unknown,
    later: Resource = { "@id": "later", resourceType: "instance" },
  ) {
    const { host, request } = setup("en");
    host.dialog = dialogRef();
    host.resources = [root, later];
    const kept = (resource: Resource) =>
      resource.resourceType === "folder" ? { resource, plan } : { resource, etag: '"1"' };
    host["prepared"] = { inventory: plan, roots: [kept(root), kept(later)] };
    host.plan.set(plan);
    request.mockRejectedValueOnce(await failure());
    await host.confirm();
    expect(request).toHaveBeenCalledOnce();
    return host;
  }
  it("names a refused record and says it changed, pointing to Check again", async () => {
    const host = await stop(record, () => new HttpError(412, "Changed"));
    expect(host.error()).toBe("Record: " + en.SelectionDeletion.ItemChanged);
    expect(host.outcome()).toBeNull();
  });
  it("names a refused record selected with a folder and points to the inventory", async () => {
    const host = await stop(record, () => new HttpError(412, "Changed"), projects);
    expect(host.error()).toBe("Record: " + en.FolderDeletion.ItemChanged);
  });
  it("names a refused record and says the session ended", async () => {
    const host = await stop(record, () => new HttpError(401, "Expired"));
    expect(host.error()).toBe("Record: " + en.FolderDeletion.SessionExpired);
  });
  it("names a refused folder and gives the folder's reason", async () => {
    const host = await stop(projects, () => answer(403, notOwner));
    expect(host.error()).toBe("Projects: " + en.FolderDeletion.NotOwner);
    expect(host.outcome()).toBeNull();
  });
  it.each([
    ["an unknown outcome", new HttpError(503, "Unavailable")],
    ["no answer", new HttpError(0, "Unreachable")],
  ])("says that items may have been deleted after %s", async (_, failure) => {
    const host = await stop(record, () => failure);
    expect(host.error()).toBe(en.SelectionDeletion.ItemsUncertain);
    expect(host.outcome()).toEqual({ status: "stopped", deleted: counts, remaining: 0 });
  });
  it.each([
    ["an unknown outcome", new HttpError(503, "Unavailable")],
    ["no answer", new HttpError(0, "Unreachable")],
  ])("points a selection with a folder to its inventory after %s", async (_, failure) => {
    const host = await stop(record, () => failure, projects);
    expect(host.error()).toBe(en.SelectionDeletion.Uncertain);
  });
  it("keeps inventory closed until expanded, precomputes rows, and resets open state on reload", async () => {
    const { host, request } = setup("en");
    host.dialog = dialogRef();
    host.plan.set(plan);
    expect(host.inventoryOpen()).toBe(false);
    expect(host.inventoryRows()).toHaveLength(plan.items.length);
    expect(host.inventoryRows()[1]?.parent).toBe("Item");

    host.inventoryOpen.set(true);
    request.mockResolvedValue({ data: plan });
    await host.load();
    expect(host.inventoryOpen()).toBe(false);
  });

  it.each([
    ["unchanged", plan.token],
    ["changed", "b".repeat(64)],
  ] as const)("collapses the inventory after a fast reload when the plan token is %s", async (_, token) => {
    const request = vi.fn().mockResolvedValue({ data: { ...plan } });
    TestBed.configureTestingModule({
      providers: [
        ...provideWorkspaceTranslations("en"),
        {
          provide: Backend,
          useValue: { request, path: () => "/folders/folder" },
        },
      ],
    });
    const fixture = TestBed.createComponent(FolderDeletionDialog);
    fixture.componentInstance.resource = { "@id": "folder", resourceType: "folder" };
    const root = hostEl(fixture);
    // jsdom does not implement HTMLDialogElement.showModal/close natively
    const dialogEl = defined(root.querySelector<HTMLDialogElement>("dialog"), "dialog");
    dialogEl.showModal = vi.fn();
    dialogEl.close = vi.fn();
    fixture.detectChanges();
    await Promise.resolve();
    await Promise.resolve();
    fixture.detectChanges();

    const firstDetails = defined(
      root.querySelector<HTMLDetailsElement>("details"),
      "inventory details",
    );
    expect(firstDetails.open).toBe(false);

    // Expand the inventory and verify rows render.
    firstDetails.open = true;
    firstDetails.dispatchEvent(new Event("toggle"));
    fixture.detectChanges();
    expect(fixture.componentInstance.inventoryOpen()).toBe(true);
    expect(root.querySelectorAll("tbody tr")).toHaveLength(plan.items.length);

    // Reload with a new plan resolving in a microtask before CD flushes.
    request.mockResolvedValueOnce({ data: { ...plan, token } });
    const warnings = vi.spyOn(console, "warn");
    try {
      await fixture.componentInstance.load();
      fixture.detectChanges();
      expect(warnings).not.toHaveBeenCalledWith(expect.stringContaining("NG0956"));
    } finally {
      warnings.mockRestore();
    }

    const reloadedDetails = defined(
      root.querySelector<HTMLDetailsElement>("details"),
      "reloaded inventory details",
    );
    expect(fixture.componentInstance.inventoryOpen()).toBe(false);
    if (token === plan.token) expect(reloadedDetails).toBe(firstDetails);
    expect(reloadedDetails.open).toBe(false);
    expect(root.querySelectorAll("tbody tr")).toHaveLength(0);

    // Expanding again renders all rows cleanly.
    reloadedDetails.open = true;
    reloadedDetails.dispatchEvent(new Event("toggle"));
    fixture.detectChanges();
    expect(root.querySelectorAll("tbody tr")).toHaveLength(plan.items.length);
  });
});

describe("a folder deletion that ends without completing", () => {
  afterEach(() => {
    for (const method of ["showModal", "close"]) Reflect.deleteProperty(HTMLDialogElement.prototype, method);
  });
  for (const [ending, words] of [
    ["stopped", "stops"],
    ["unanswered", "loses its reply"],
  ] as const)
    it(`no longer cuts the folder's items when the deletion ${words}`, async () => {
      // jsdom has no showModal and no close.
      for (const method of ["showModal", "close"])
        Object.defineProperty(HTMLDialogElement.prototype, method, { configurable: true, writable: true, value: vi.fn() });
      const m = await workspaceRig();
      Object.assign(m.api, { path: Backend.prototype.path });
      const listing = m.api.request.getMockImplementation();
      m.api.request.mockImplementation(async (path, method, ...rest) => {
        if (!path.endsWith("/deletion")) return defined(listing, "listing")(path, method, ...rest);
        if (method !== "POST") return { data: plan };
        if (ending === "unanswered") throw new HttpError(0, "Unreachable");
        return { data: { status: "stopped", deleted: { ...counts, instance: 2 }, remaining: 3 } };
      });
      m.host.cutItems.set([resource("instance-3", "instance"), resource("elsewhere", "instance")]);
      m.host.dialog.set({ action: "delete", resource: resource("folder", "folder"), folder: "home" });
      m.fixture.detectChanges();
      // The dialog is loaded when it is first opened.
      const dialog = await vi.waitFor(
        () => defined(m.fixture.debugElement.query(By.directive(FolderDeletionDialog)), "dialog")
          .componentInstance as FolderDeletionDialog,
      );
      await vi.waitFor(() => expect(dialog.plan()).toEqual(plan));
      await dialog.confirm();
      expect(m.host.cutItems().map((r) => r["@id"])).toEqual(["elsewhere"]);
      m.fixture.destroy();
    });
});

describe("folder deletion compatibility with legacy 5-count and current 6-count replies", () => {
  it("normalizes legacy 5-count plans and stopped outcomes without mutating server replies", async () => {
    const { host, request } = setup("en");
    host.dialog = dialogRef();
    const legacyPlanCounts = { folder: 1, template: 0, element: 0, field: 0, instance: 4 };
    const legacyPlan = { ...plan, counts: legacyPlanCounts };
    const legacyDeleted = { folder: 0, template: 0, element: 0, field: 0, instance: 2 };
    request
      .mockResolvedValueOnce({ data: legacyPlan })
      .mockResolvedValueOnce({
        data: { status: "stopped", deleted: legacyDeleted, remaining: 3 },
      });

    await host.load();
    expect(host.plan()?.counts).toEqual({ ...counts, folder: 1, instance: 4 });
    expect(Object.hasOwn(legacyPlanCounts, "value-constraint")).toBe(false);

    await host.confirm();
    expect(host.outcome()?.deleted).toEqual({ ...counts, instance: 2 });
    expect(host.confirmedCounts()).toEqual({ ...counts, instance: 2 });
    expect(Object.hasOwn(legacyDeleted, "value-constraint")).toBe(false);
  });

  it("handles 6-count plans with value constraints and fails closed on a legacy 5-count outcome", async () => {
    const { host, request } = setup("en");
    host.dialog = dialogRef();
    const vcPlan: DeletionPlan = {
      token: "c".repeat(64),
      allowed: true,
      counts: { ...counts, folder: 1, "value-constraint": 1 },
      items: [
        {
          id: "folder",
          name: "Folder",
          type: "folder",
          parentId: null,
          depth: 0,
          deletable: true,
          protectedFolder: false,
          instancesInside: 0,
          instancesOutside: 0,
        },
        {
          id: "vc-1",
          name: "Specimen identifier",
          type: "value-constraint",
          parentId: "folder",
          depth: 1,
          deletable: true,
          protectedFolder: false,
          instancesInside: 0,
          instancesOutside: 0,
        },
      ],
      restrictedItems: 0,
      protectedFolders: 0,
      templatesWithInstances: 0,
      templatesWithOutsideInstances: 0,
      instancesOutside: 0,
    };
    request
      .mockResolvedValueOnce({ data: vcPlan })
      .mockResolvedValueOnce({
        data: {
          status: "stopped",
          deleted: { folder: 0, template: 0, element: 0, field: 0, instance: 0 },
          remaining: 2,
        },
      });

    await host.load();
    expect(host.plan()?.counts["value-constraint"]).toBe(1);
    await host.confirm();
    expect(host.error()).toBe(en.FolderDeletion.Uncertain);
    expect(host.outcome()).toBeNull();
  });
});
