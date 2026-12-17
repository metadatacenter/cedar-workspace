import { TestBed } from "@angular/core/testing";
import { describe, it, expect, vi } from "vitest";
import { Backend } from "./backend.service";
import { SelectionDeletion, emptyCounts } from "./selection-deletion";
import { FolderDeletionDialog, DeletionPlan } from "./folder-deletion-dialog";
import { Resource, ResourceType } from "./resource";
import { I18n, provideWorkspaceTranslations } from "./i18n";
import hu from "../assets/i18n/hu.json";
import { defined } from "../testing/defined";
import { deferredCall } from "../testing/deferred";
import { dialogRef } from "../testing/dialog";
const resource = (id: string, type: ResourceType = "instance"): Resource => ({
  "@id": id,
  resourceType: type,
  "schema:name": id,
  numberOfInstances: 0,
  currentUserPermissions: { capabilities: ["deleteResource"] },
});
const folder = resource("folder", "folder"),
  nested = resource("nested", "folder"),
  a = resource("a"),
  b = resource("b");
function plan(resources: Resource[], allowed = true): DeletionPlan {
  const counts = emptyCounts();
  resources.forEach((r) => counts[r.resourceType]++);
  return {
    token: "token",
    allowed,
    counts,
    items: resources.map((r, i) => ({
      id: r["@id"],
      name: r["@id"],
      type: r.resourceType,
      parentId: i ? defined(resources[0], "first resource")["@id"] : null,
      depth: i ? 1 : 0,
      deletable: allowed,
      protectedFolder: false,
      instancesInside: 0,
      instancesOutside: 0,
    })),
    restrictedItems: allowed ? 0 : resources.length,
    protectedFolders: 0,
    templatesWithInstances: 0,
    templatesWithOutsideInstances: 0,
    instancesOutside: 0,
  };
}
/** A server's answer, whose body these specs vary beyond what a valid answer holds. */
interface Reply<T> {
  data: T;
  etag?: string | null;
}
function setup(plans: Record<string, DeletionPlan> = {}, language: "en" | "hu" = "en") {
  const request = vi.fn<
    (path: string, method?: string, body?: unknown, etag?: string) => Promise<Reply<unknown>>
  >(async (path) => ({ data: plans[path] }));
  const report = vi.fn(async (r: Resource) => ({ data: r }));
  const snapshot = vi.fn<(r: Resource, content?: boolean) => Promise<Reply<Resource | undefined>>>(
    async (r) => ({ data: r, etag: '"content-7"' }),
  );
  TestBed.configureTestingModule({
    providers: [
      ...provideWorkspaceTranslations(language),
      {
        provide: Backend,
        useValue: {
          request,
          report,
          snapshot,
          path: (r: Resource) => "/" + r["@id"],
        },
      },
    ],
  });
  return {
    request,
    report,
    snapshot,
    service: TestBed.inject(SelectionDeletion),
    host: TestBed.runInInjectionContext(() => new FolderDeletionDialog()),
  };
}
describe("selection deletion preparation", () => {
  it("counts ancestors, selected children and duplicate selections once and submits only root tokens", async () => {
    const { service, request, report } = setup({
      "/folder/deletion": plan([folder, nested, a]),
      "/nested/deletion": plan([nested, a]),
    });
    const result = await service.prepare([a, nested, folder, a, b]);
    expect(result.inventory.counts).toEqual({
      ...emptyCounts(),
      folder: 2,
      instance: 2,
    });
    expect(result.roots.map((r) => r.resource["@id"])).toEqual(["folder", "b"]);
    expect(report).toHaveBeenCalledTimes(1);
    request.mockResolvedValue({
      data: {
        status: "completed",
        deleted: defined(result.roots[0]?.plan, "deletion plan").counts,
        remaining: 0,
      },
    });
    await service.execute(defined(result.roots[0], "first root"));
    expect(request).toHaveBeenLastCalledWith("/folder/deletion", "POST", {
      token: "token",
    });
    await service.execute(defined(result.roots[1], "second root"));
    expect(request).toHaveBeenLastCalledWith(
      "/b",
      "DELETE",
      undefined,
      '"content-7"',
    );
  });
  it("keeps restricted redacted descendants in the inventory and blocks the entire selection", async () => {
    const p = plan([folder, a], false);
    const second = defined(p.items[1], "second item");
    second.id = null;
    second.name = null;
    const { service } = setup({ "/folder/deletion": p });
    const result = await service.prepare([folder, b]);
    expect(result.inventory.allowed).toBe(false);
    expect(result.inventory.counts.instance).toBe(2);
    expect(result.inventory.restrictedItems).toBe(2);
  });
  it("does not require a separate child-owner token when an ancestor inventory covers it", async () => {
    const { service, request } = setup();
    request.mockImplementation(async (path) => {
      if (path === "/nested/deletion") throw new Error("403");
      return { data: plan([folder, nested]) };
    });
    expect((await service.prepare([nested, folder])).roots).toHaveLength(1);
  });
  it("fails closed for an unavailable root inventory", async () => {
    const { service, request } = setup();
    request.mockRejectedValue(new Error("timeout"));
    await expect(service.prepare([folder, a])).rejects.toThrow();
    // Every request it made was a read.
    expect(request.mock.calls.every((c) => (c[1] ?? "GET") === "GET" && c[2] === undefined)).toBe(true);
  });
  it("fails closed if independent folder inventories overlap after a concurrent move", async () => {
    const { service } = setup({
      "/folder/deletion": plan([folder, a]),
      "/nested/deletion": plan([nested, a]),
    });
    await expect(service.prepare([folder, nested])).rejects.toThrow();
  });
  it("checks fresh permission and refuses templates with references", async () => {
    const { service, report } = setup();
    report.mockResolvedValueOnce({
      data: { ...a, currentUserPermissions: { capabilities: [] } },
    });
    expect((await service.prepare([a])).inventory.allowed).toBe(false);
    const t = { ...resource("t", "template"), numberOfInstances: 4 };
    const prepared = await service.prepare([t]);
    expect(prepared.inventory.allowed).toBe(false);
    expect(prepared.inventory.instancesOutside).toBe(4);
  });
  it("requires a content ETag and known template reference count", async () => {
    const { service, snapshot } = setup();
    snapshot.mockResolvedValueOnce({ data: a, etag: null });
    await expect(service.prepare([a])).rejects.toThrow();
    await expect(
      service.prepare([
        { ...resource("t", "template"), numberOfInstances: undefined },
      ]),
    ).rejects.toThrow();
  });
});
describe("selection confirmation", () => {
  it.each(["uncommitted", "missing", "inaccessible"])(
    "preserves confirmed progress through inventory outages after an uncertain %s delete",
    async (outcome) => {
      const { host, service, request, report, snapshot } = setup({
        "/folder/deletion": plan([folder, nested, a]),
      });
      host.resources = [folder, b, resource("c")];
      host.dialog = dialogRef();
      await host.load();
      request.mockClear();
      request
        .mockResolvedValueOnce({
          data: {
            status: "completed",
            deleted: plan([folder, nested, a]).counts,
            remaining: 0,
          },
        })
        .mockRejectedValueOnce(new Error("Lost reply"));
      await host.confirm();
      const confirmed = { ...emptyCounts(), folder: 2, instance: 1 };
      expect(host.confirmedCounts()).toEqual(confirmed);
      expect(request).toHaveBeenCalledTimes(2);
      for (const failure of ["503", "Disconnected", "503"]) {
        report.mockRejectedValueOnce(new Error(failure));
        await host.load();
        expect(host.plan()).toBeNull();
        expect(host.error()).toContain(
          "complete selection could not be checked",
        );
        expect(host.outcome()?.deleted).toEqual(confirmed);
        await host.confirm();
        expect(request).toHaveBeenCalledTimes(2);
      }
      if (outcome !== "uncommitted") {
        report.mockRejectedValueOnce(
          new Error(outcome === "missing" ? "404" : "403"),
        );
        await host.load();
        await host.confirm();
        expect(host.plan()).toBeNull();
        expect(host.confirmedCounts()).toEqual(confirmed);
        expect(request).toHaveBeenCalledTimes(2);
        // A fresh selection is needed; neither absence nor lack of access proves deletion.
        const prepared = await service.prepare([resource("c")]);
        expect(prepared.roots.map((r) => r.resource["@id"])).toEqual(["c"]);
        expect(defined(prepared.roots[0], "first root").etag).toBe('"content-7"');
        await service.execute(defined(prepared.roots[0], "first root"));
        expect(request).toHaveBeenLastCalledWith(
          "/c",
          "DELETE",
          undefined,
          '"content-7"',
        );
        expect(request).toHaveBeenCalledTimes(3);
        return;
      }
      report.mockImplementation(async (r) => ({
        data:
          r["@id"] === "c"
            ? { ...r, currentUserPermissions: { capabilities: [] } }
            : r,
      }));
      await host.load();
      expect(host.plan()?.allowed).toBe(false);
      await host.confirm();
      expect(request).toHaveBeenCalledTimes(2);
      report.mockImplementation(async (r) => ({ data: r }));
      snapshot.mockImplementation(async (r) => ({
        data: r,
        etag: '"fresh-' + r["@id"] + '"',
      }));
      await host.load();
      expect(host.plan()?.counts.instance).toBe(2);
      expect(host.confirmedCounts()).toEqual(confirmed);
      expect(request).toHaveBeenCalledTimes(2); // Preparation never resumes deletion itself.
      await host.confirm();
      expect(request.mock.calls.slice(2)).toEqual([
        ["/b", "DELETE", undefined, '"fresh-b"'],
        ["/c", "DELETE", undefined, '"fresh-c"'],
      ]);
      expect(host.confirmedCounts()).toEqual({ ...confirmed, instance: 3 });
      expect(host.dialog.nativeElement.close).toHaveBeenCalledOnce();
    },
  );
  // Items alone have no inventory to refresh, so their check points to Check again. A selection
  // with a folder keeps the inventory's words.
  it.each([
    ["items alone", [a, b], "SelectionDeletion.ItemsUnavailable"],
    ["a folder", [folder, b], "SelectionDeletion.InventoryUnavailable"],
  ])("says a check of %s could not be completed in the selection's own words", async (_, resources, key) => {
    const { host, report } = setup({ "/folder/deletion": plan([folder, a]) });
    host.resources = resources;
    report.mockRejectedValueOnce(new Error("503"));
    await host.load();
    expect(host.plan()).toBeNull();
    expect(host.error()).toBe(TestBed.inject(I18n).t(key));
  });
  it("stops at the first uncertain write, retains confirmed progress, and never automatically retries", async () => {
    const { host, request } = setup();
    host.resources = [a, b, resource("c")];
    await host.load();
    request
      .mockResolvedValueOnce({ data: undefined })
      .mockRejectedValueOnce(new Error("timeout"));
    await host.confirm();
    expect(request).toHaveBeenCalledTimes(2);
    expect(host.confirmedCounts().instance).toBe(1);
    expect(host.plan()).toBeNull();
    expect(host.error()).toContain("Some items may already have been deleted");
    await host.confirm();
    expect(request).toHaveBeenCalledTimes(2);
    await host.load();
    expect(host.plan()?.counts.instance).toBe(2);
  });
  it("retains server-reported partial progress and does not attempt later roots", async () => {
    const { host, request } = setup({ "/folder/deletion": plan([folder, a]) });
    host.resources = [folder, b];
    await host.load();
    request.mockClear();
    request.mockResolvedValue({
      data: {
        status: "stopped",
        deleted: { ...emptyCounts(), instance: 1 },
        remaining: 1,
        code: "FOLDER_DELETE_ITEM_CHANGED",
      },
    });
    await host.confirm();
    expect(host.outcome()?.deleted.instance).toBe(1);
    expect(request).toHaveBeenCalledTimes(1);
    expect(host.plan()).toBeNull();
  });
  it("cancel and a blocked inventory issue no writes", async () => {
    const { host, request } = setup({
      "/folder/deletion": plan([folder, a], false),
    });
    host.resources = [folder];
    await host.load();
    await host.confirm();
    host.close();
    expect(request).toHaveBeenCalledTimes(1);
  });
  it("ignores duplicate confirmation and refuses Escape while deleting", async () => {
    const { host, request } = setup();
    host.resources = [a];
    await host.load();
    const deletion = deferredCall<Reply<unknown>>("deletion request");
    request.mockImplementation(deletion.answer);
    host.dialog = dialogRef();
    const closed = vi.fn(),
      saved = vi.fn();
    host.closed.subscribe(closed);
    host.saved.subscribe(saved);
    const pending = host.confirm();
    await host.confirm();
    host.close();
    expect(request).toHaveBeenCalledTimes(1);
    expect(closed).not.toHaveBeenCalled();
    deletion.resolve({ data: undefined });
    await pending;
    expect(saved).toHaveBeenCalledOnce();
  });
});

describe("selection deletion rules", () => {
  const unavailable = () =>
    TestBed.inject(I18n).t("SelectionDeletion.InventoryUnavailable");
  it("refuses an empty selection", async () => {
    const { service } = setup();
    await expect(service.prepare([])).rejects.toThrow(unavailable());
  });
  it("refuses folder inventories that each claim the other", async () => {
    const { service } = setup({
      "/folder/deletion": plan([folder, nested]),
      "/nested/deletion": plan([nested, folder]),
    });
    await expect(service.prepare([folder, nested])).rejects.toThrow(
      unavailable(),
    );
  });
  it("reads each selected item's content, whose ETag guards its delete", async () => {
    const { service, snapshot } = setup();
    await service.prepare([a]);
    expect(snapshot).toHaveBeenCalledWith(a, true, undefined);
  });
  it("refuses an item whose report, content or ETag cannot be trusted", async () => {
    const { service, report, snapshot } = setup();
    report.mockResolvedValueOnce({ data: { ...a, "@id": "other" } });
    await expect(service.prepare([a])).rejects.toThrow(unavailable());
    snapshot.mockResolvedValueOnce({
      data: { ...a, "@id": "other" },
      etag: '"7"',
    });
    await expect(service.prepare([a])).rejects.toThrow(unavailable());
    snapshot.mockResolvedValueOnce({ data: undefined, etag: '"7"' });
    await expect(service.prepare([a])).rejects.toThrow(unavailable());
    snapshot.mockResolvedValueOnce({ data: a, etag: "  " });
    await expect(service.prepare([a])).rejects.toThrow(unavailable());
    snapshot.mockResolvedValueOnce({ data: a, etag: null });
    await expect(service.prepare([a])).rejects.toThrow(unavailable());
  });
  it.each([1.5, -1])(
    "refuses a template whose instance count is %s",
    async (numberOfInstances) => {
      const { service } = setup();
      await expect(
        service.prepare([{ ...resource("t", "template"), numberOfInstances }]),
      ).rejects.toThrow(unavailable());
    },
  );
  it("counts instances against templates only", async () => {
    const { service } = setup();
    const element = { ...resource("e", "element"), numberOfInstances: 3 };
    const prepared = await service.prepare([element]);
    expect(prepared.inventory.allowed).toBe(true);
    expect(prepared.inventory.instancesOutside).toBe(0);
  });
  it("lists a selected item under its identity and name, as an unprotected top-level item", async () => {
    const { service, snapshot } = setup();
    snapshot.mockResolvedValueOnce({
      data: { ...a, "schema:name": "Saved name" },
      etag: '"7"',
    });
    const prepared = await service.prepare([a]);
    expect(prepared.inventory.items).toEqual([
      {
        id: "a",
        name: "Saved name",
        type: "instance",
        parentId: null,
        depth: 0,
        deletable: true,
        protectedFolder: false,
        instancesInside: 0,
        instancesOutside: 0,
        instancesOutsideRestricted: 0,
        accessibleOutsideInstances: [],
      },
    ]);
    // The inventory combines separate plans; only each folder's own plan carries a token.
    expect(prepared.inventory.token).toBe("");
  });
  it("lists an item with no name as Untitled in the person's language", async () => {
    const { service } = setup({}, "hu");
    const prepared = await service.prepare([{ ...a, "schema:name": "" }]);
    expect(defined(prepared.inventory.items[0], "first item").name).toBe(hu.Common.Untitled);
  });
  it("summarizes protected folders and templates with instances across the selection", async () => {
    const p = plan(
      [
        folder,
        nested,
        resource("t", "template"),
        resource("u", "template"),
        resource("i"),
      ],
      false,
    );
    defined(p.items[1], "second item").protectedFolder = true;
    defined(p.items[2], "third item").instancesInside = 1;
    defined(p.items[3], "fourth item").instancesOutside = 2;
    Object.assign(p, {
      protectedFolders: 1,
      templatesWithInstances: 2,
      templatesWithOutsideInstances: 1,
      instancesOutside: 2,
    });
    const { service } = setup({ "/folder/deletion": p });
    const outside = { ...resource("x", "template"), numberOfInstances: 1 };
    const prepared = await service.prepare([folder, outside, b]);
    expect(prepared.inventory).toMatchObject({
      allowed: false,
      protectedFolders: 1,
      templatesWithInstances: 3,
      templatesWithOutsideInstances: 2,
      instancesOutside: 3,
    });
  });
  it("sends no deletion for a folder plan that is invalid or not allowed", async () => {
    const { service, request } = setup();
    await expect(
      service.execute({ resource: folder, plan: plan([folder, a], false) }),
    ).rejects.toThrow(unavailable());
    await expect(
      service.execute({
        resource: folder,
        plan: { ...plan([folder, a]), token: "" },
      }),
    ).rejects.toThrow(unavailable());
    expect(request).not.toHaveBeenCalled();
  });
  it.each([undefined, "  "])(
    "sends no delete for an item without an ETag (%s)",
    async (etag) => {
      const { service, request } = setup();
      await expect(service.execute({ resource: a, etag })).rejects.toThrow(
        unavailable(),
      );
      expect(request).not.toHaveBeenCalled();
    },
  );
  it("normalizes legacy 5-count folder plans and outcomes without mutating inputs", async () => {
    const legacyCounts = { folder: 1, template: 0, element: 0, field: 0, instance: 1 };
    const legacyPlan = { ...plan([folder, a]), counts: legacyCounts };
    const legacyDeleted = { folder: 1, template: 0, element: 0, field: 0, instance: 1 };
    const { service, request } = setup();
    request
      .mockResolvedValueOnce({ data: legacyPlan })
      .mockResolvedValueOnce({
        data: { status: "completed", deleted: legacyDeleted, remaining: 0 },
      });

    const prepared = await service.prepare([folder]);
    expect(prepared.inventory.counts).toEqual({
      ...emptyCounts(),
      folder: 1,
      instance: 1,
    });
    expect(Object.hasOwn(legacyCounts, "value-constraint")).toBe(false);

    const outcome = await service.execute(defined(prepared.roots[0], "folder root"));
    expect(outcome).toEqual({
      status: "completed",
      deleted: { ...emptyCounts(), folder: 1, instance: 1 },
      remaining: 0,
    });
    expect(Object.hasOwn(legacyDeleted, "value-constraint")).toBe(false);
  });
  it("handles mixed selections with value constraints and rejects legacy 5-count outcomes for them", async () => {
    const vcInFolder = resource("vc-in-folder", "value-constraint");
    const vcStandalone = resource("vc-standalone", "value-constraint");
    const vcFolderPlan = plan([folder, vcInFolder]);
    const { service, request } = setup({ "/folder/deletion": vcFolderPlan });

    const prepared = await service.prepare([folder, vcStandalone]);
    expect(prepared.inventory.counts).toEqual({
      ...emptyCounts(),
      folder: 1,
      "value-constraint": 2,
    });

    // Standalone value-constraint executes with DELETE and reports normalized counts.
    const standaloneOutcome = await service.execute(
      defined(prepared.roots[1], "standalone value-constraint root"),
    );
    expect(standaloneOutcome.deleted).toEqual({
      ...emptyCounts(),
      "value-constraint": 1,
    });

    // Folder containing a value-constraint rejects a legacy 5-count outcome.
    request.mockResolvedValueOnce({
      data: {
        status: "completed",
        deleted: { folder: 1, template: 0, element: 0, field: 0, instance: 0 },
        remaining: 0,
      },
    });
    await expect(
      service.execute(defined(prepared.roots[0], "folder root")),
    ).rejects.toThrow(TestBed.inject(I18n).t("SelectionDeletion.Uncertain"));
  });

  it("enriches blocked selected templates with permission-scoped references when available", async () => {
    const tpl = { ...resource("t", "template"), numberOfInstances: 3 };
    const { service, request } = setup();
    request.mockImplementation(async (path: string) => {
      if (path === "/t/references") {
        return {
          data: {
            totalCount: 3,
            restrictedCount: 1,
            instances: [
              {
                id: "inst-1",
                name: "Visible record",
                parentId: "folder-other",
                parentName: "Other folder",
              },
              {
                id: "inst-2",
                name: "Shared record",
                parentId: null,
                parentName: null,
              },
            ],
          },
        };
      }
      return { data: undefined };
    });
    const prepared = await service.prepare([tpl]);
    expect(prepared.inventory.allowed).toBe(false);
    expect(prepared.inventory.instancesOutside).toBe(3);
    expect(prepared.inventory.instancesOutsideRestricted).toBe(1);
    const tplItem = defined(prepared.inventory.items[0], "template item");
    expect(tplItem.instancesOutsideRestricted).toBe(1);
    expect(tplItem.accessibleOutsideInstances).toHaveLength(2);
    expect(tplItem.accessibleOutsideInstances?.[0]?.name).toBe("Visible record");
  });
});
