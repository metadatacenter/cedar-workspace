import { overdueSave } from "./change-under-way";
import { defined } from "../testing/defined";
import { deferredCall } from "../testing/deferred";
import { Confirmation } from "./confirmation";
import { TestBed } from "@angular/core/testing";
import { beforeEach, afterEach, describe, expect, it, vi, type Mock } from "vitest";
import {
  listedGroups,
  PermissionsDialog,
  Permissions,
  Principal,
} from "./permissions-dialog";
import { Backend, HttpError } from "./backend.service";
import en from "../assets/i18n/en.json";
import { Resource } from "./resource";
const owner: Principal = { "@id": "owner", firstName: "Owner" };
const user: Principal = { "@id": "user", firstName: "Other" };
const everyone: Principal = {
  "@id": "everyone",
  "schema:name": "everyone",
  specialGroup: true,
};
const resource: Resource = {
  "@id": "artifact",
  resourceType: "template",
  "schema:name": "Template",
  currentUserPermissions: {
    capabilities: ["readResource", "manageGrants", "transferOwnership"],
  },
};
const initial: Permissions = {
  owner,
  userPermissions: [],
  groupPermissions: [],
};

/** What the server answers a request with. */
type Reply = { data: unknown; etag?: string };
type Request = (path: string, method?: string, body?: unknown, etag?: string | null) => Promise<Reply>;
type Report = (r: Resource) => Promise<{ data: unknown }>;

describe("Permissions dialog", () => {
  let host: PermissionsDialog;
  let api: {
    request: Mock<Request>;
    report: Mock<Report>;
    path: () => string;
    profile: { "@id": string };
    config: { groupRestAPI: string; resourceRestAPI: string };
  };
  beforeEach(async () => {
    api = {
      report: vi.fn<Report>().mockResolvedValue({ data: resource }),
      path: () => "/templates/artifact",
      profile: { "@id": "owner" },
      config: { groupRestAPI: "https://groups.example", resourceRestAPI: "https://resource.example" },
      request: vi.fn<Request>(async (path) => {
        if (path.startsWith("/users?")) return { data: { users: [owner, user] } };
        if (path.endsWith("/groups?limit=500")) return { data: { groups: [everyone] } };
        return { data: structuredClone(initial), etag: '"revision-1"' };
      }),
    };
    TestBed.configureTestingModule({
      providers: [{ provide: Backend, useValue: api }],
    });
    host = TestBed.runInInjectionContext(() => new PermissionsDialog());
    host.resource = resource;
    await host.load();
    // The picker finds a user before the person can choose one.
    await search("Other");
    api.request.mockClear();
    vi.spyOn(TestBed.inject(Confirmation), "confirm").mockResolvedValue(true);
  });
  afterEach(() => vi.restoreAllMocks());
  const search = (text: string) => host.findUsers()(text, new AbortController().signal);
  it.each(["unchanged", "wrong-role", "wrong-owner"])(
    "rejects a valid but %s ACL acknowledgement",
    async (outcome) => {
      const before = host.permissions();
      host.selectPerson("user");
      host.role = "editor";
      api.request.mockResolvedValue({
        data: {
          ...initial,
          owner: outcome === "wrong-owner" ? user : owner,
          userPermissions:
            outcome === "unchanged"
              ? []
              : [
                  {
                    user,
                    role: outcome === "wrong-role" ? "viewer" : "editor",
                  },
                ],
        },
        etag: '"unconfirmed"',
      });
      await host.add();
      expect(host.stale()).toBe(true);
      expect(host.permissions()).toBe(before);
      expect(host.etag).toBe('"revision-1"');
      expect(host.notice()).toBe("");
      expect(host.personId).toBe("user");
      await host.add();
      expect(api.request).toHaveBeenCalledTimes(1);
    },
  );
  it("does not close for an ownership response naming the old owner", async () => {
    host.permissions.set({
      ...initial,
      userPermissions: [{ user, role: "editor" }],
    });
    const close = vi.spyOn(host.closed, "emit");
    api.request.mockResolvedValue({
      data: host.permissions(),
      etag: '"unconfirmed"',
    });
    await host.transfer(defined(host.grants[0], "grant 0"));
    expect(host.stale()).toBe(true);
    expect(close).not.toHaveBeenCalled();
    expect(host.notice()).toBe("");
    expect(host.etag).toBe('"revision-1"');
  });
  it("accepts reordered grants with refreshed display names", async () => {
    const another = { "@id": "another" };
    host.permissions.set({
      ...initial,
      userPermissions: [
        { user, role: "viewer" },
        { user: another, role: "viewer" },
      ],
    });
    api.request.mockResolvedValue({
      data: {
        ...initial,
        userPermissions: [
          { user: { ...another, firstName: "Updated" }, role: "viewer" },
          { user, role: "editor" },
        ],
      },
      etag: '"revision-2"',
    });
    await host.changeRole(defined(host.grants[0], "grant 0"), "editor");
    expect(host.stale()).toBe(false);
    expect(host.notice()).not.toBe("");
    expect(host.etag).toBe('"revision-2"');
  });
  it("saves a selected principal immediately with identifier-only grants and the permissions revision", async () => {
    host.selectPerson("user");
    host.role = "editor";
    api.request.mockResolvedValue({
      data: { ...initial, userPermissions: [{ user, role: "editor" }] },
      etag: '"revision-2"',
    });
    await host.add();
    expect(api.request).toHaveBeenCalledWith(
      "/templates/artifact/permissions",
      "PUT",
      {
        owner: { "@id": "owner" },
        userPermissions: [{ user: { "@id": "user" }, role: "editor" }],
        groupPermissions: [],
      },
      '"revision-1"',
    );
    expect(host.etag).toBe('"revision-2"');
    expect(host.personId).toBe("");
    expect(defined(host.grants[0], "grant 0").role).toBe("editor");
  });
  it("limits Everyone to Viewer and excludes the owner and existing grants from the picker", async () => {
    host.selectPerson("everyone");
    host.role = "manager";
    await host.add();
    expect(api.request).not.toHaveBeenCalled();
    expect(host.options.map((p) => p.id)).not.toContain("owner");
    host.permissions.set({
      ...initial,
      userPermissions: [{ user, role: "viewer" }],
    });
    expect(host.options.map((p) => p.id)).not.toContain("user");
  });
  it("keeps the form mounted and blocks writes until refreshed privileges arrive", async () => {
    host.selectPerson("user");
    api.request.mockResolvedValue({
      data: { ...initial, userPermissions: [{ user, role: "viewer" }] },
      etag: '"revision-2"',
    });
    const refresh = deferredCall<{ data: unknown }>("privilege refresh");
    api.report.mockImplementationOnce(refresh.answer);
    const adding = host.add();
    await vi.waitFor(() => expect(refresh.called()).toBe(true));
    expect(host.current()).toBe(resource);
    expect(host.canManage).toBe(true);
    expect(host.busy()).toBe(true);
    await host.remove(defined(host.grants[0], "grant 0"));
    expect(api.request).toHaveBeenCalledTimes(1);
    refresh.resolve({
      data: {
        ...resource,
        currentUserPermissions: { capabilities: ["readResource"] },
      },
    });
    await adding;
    expect(host.canManage).toBe(false);
    expect(host.busy()).toBe(false);
  });
  it("disables mutations when a successful save cannot refresh privileges", async () => {
    host.selectPerson("user");
    api.request.mockResolvedValue({
      data: { ...initial, userPermissions: [{ user, role: "viewer" }] },
      etag: '"revision-2"',
    });
    api.report.mockRejectedValue(new HttpError(503, "No report"));
    await host.add();
    expect(host.canManage).toBe(false);
    expect(host.canTransfer).toBe(false);
    expect(host.error()).toBe("Something went wrong on the server (503). Reload permissions to continue.");
    host.selectPerson("user");
    await host.add();
    expect(api.request).toHaveBeenCalledTimes(1);
  });
  it("keeps failed changes visible and blocks retries with a stale revision until explicit reload", async () => {
    host.selectPerson("user");
    host.role = "editor";
    api.request.mockRejectedValue(
      new HttpError(412, "Permissions changed since they were read"),
    );
    await host.add();
    expect(host.grants).toEqual([]);
    expect(host.personId).toBe("user");
    expect(host.role).toBe("editor");
    expect(host.failedChange()).toContain("Other");
    expect(host.stale()).toBe(true);
    await host.add();
    expect(api.request).toHaveBeenCalledTimes(1);
  });
  it("uses the permissions revision for confirmed user-only ownership transfer and refreshes capabilities", async () => {
    host.permissions.set({
      ...initial,
      userPermissions: [{ user, role: "viewer" }],
      groupPermissions: [{ group: everyone, role: "viewer" }],
    });
    await host.transfer(defined(host.grants[1], "grant 1"));
    expect(TestBed.inject(Confirmation).confirm).not.toHaveBeenCalled();
    const transferred = {
      owner: user,
      userPermissions: [],
      groupPermissions: [],
    };
    api.request.mockResolvedValue({ data: transferred, etag: '"revision-2"' });
    api.report.mockResolvedValue({
      data: {
        ...resource,
        currentUserPermissions: { capabilities: ["readResource"] },
      },
    });
    await host.transfer(defined(host.grants[0], "grant 0"));
    expect(api.request).toHaveBeenCalledWith(
      "/templates/artifact/permissions",
      "PATCH",
      { newOwnerId: "user" },
      '"revision-1"',
    );
    expect(host.permissions()?.owner).toEqual(user);
    expect(host.canManage).toBe(false);
    expect(host.canTransfer).toBe(false);
  });
  it("allows ownership transfer self-demotion when no revision is returned", async () => {
    host.permissions.set({
      ...initial,
      userPermissions: [{ user, role: "viewer" }],
    });
    api.request.mockResolvedValue({
      data: { ...initial, owner: user, userPermissions: [] },
    });
    api.report.mockResolvedValue({
      data: {
        ...resource,
        currentUserPermissions: { capabilities: ["readResource"] },
      },
    });
    await host.transfer(defined(host.grants[0], "grant 0"));
    expect(host.error()).toBe("");
    expect(host.canManage).toBe(false);
    expect(host.canTransfer).toBe(false);
  });
  it("closes an open native dialog before restoring focus on destroy", () => {
    const order: string[] = [];
    const trigger = document.createElement("button");
    document.body.append(trigger);
    vi.spyOn(trigger, "focus").mockImplementation(() => {
      order.push("focus");
    });
    const dialog = document.createElement("dialog");
    Object.defineProperty(dialog, "open", { value: true, configurable: true });
    dialog.close = vi.fn(() => {
      order.push("close");
    });
    host["originalFocus"] = trigger;
    host.dialog = { nativeElement: dialog };
    host.ngOnDestroy();
    expect(order).toEqual(["close", "focus"]);
    trigger.remove();
  });
  it("retains Everyone's special identity when permission extracts omit the flag", async () => {
    host.permissions.set({
      ...initial,
      groupPermissions: [
        {
          group: { "@id": "everyone", "schema:name": "Everybody" },
          role: "viewer",
        },
      ],
    });
    expect(defined(host.grants[0], "grant 0").node.specialGroup).toBe(true);
    expect(host.principalName(defined(host.grants[0], "grant 0").node)).toBe("Everyone");
    await host.changeRole(defined(host.grants[0], "grant 0"), "manager");
    expect(api.request).not.toHaveBeenCalled();
  });
  it("marks a group that only shares the built-in group's name, once the group list tells them apart", () => {
    const group = { "@id": "old", "schema:name": "Everyone" };
    host.permissions.set({ ...initial, groupPermissions: [{ group, role: "viewer" }] });
    // The list may lack a group that has a role. It could then be either.
    expect(host.grantRows().map((row) => row.name)).toEqual(["Everyone"]);
    host.groups.set(listedGroups([...host.groups(), group]));
    expect(host.grantRows().map((row) => row.name)).toEqual(["Everyone, not the built-in group"]);
    expect(host.options.map((option) => option.name)).toEqual(["Everyone"]);
  });
  it("honors cancelled ownership transfer", async () => {
    host.permissions.set({
      ...initial,
      userPermissions: [{ user, role: "viewer" }],
    });
    vi.mocked(TestBed.inject(Confirmation).confirm).mockResolvedValue(false);
    await host.transfer(defined(host.grants[0], "grant 0"));
    expect(api.request).not.toHaveBeenCalled();
  });
  it("does not allow mutations for a viewer", async () => {
    api.report.mockResolvedValue({
      data: {
        ...resource,
        currentUserPermissions: { capabilities: ["readResource"] },
      },
    });
    await host.load();
    expect(api.request).toHaveBeenCalledTimes(2);
    expect(host.canManage).toBe(false);
    host.permissions.set({
      ...initial,
      userPermissions: [{ user, role: "viewer" }],
    });
    api.request.mockClear();
    await host.changeRole(defined(host.grants[0], "grant 0"), "manager");
    await host.remove(defined(host.grants[0], "grant 0"));
    await host.transfer(defined(host.grants[0], "grant 0"));
    expect(api.request).not.toHaveBeenCalled();
  });
  it("refuses writes with no revision and serializes pending mutations", async () => {
    host.selectPerson("user");
    host.etag = null;
    await host.add();
    expect(api.request).not.toHaveBeenCalled();
    expect(host.error()).toContain("revision");
    await host.load();
    host.selectPerson("user");
    api.request.mockClear();
    api.request.mockReturnValue(new Promise(() => {}));
    void host.add();
    await host.add();
    expect(api.request).toHaveBeenCalledTimes(1);
    const closed = vi.spyOn(host.closed, "emit");
    host.close();
    expect(closed).not.toHaveBeenCalled();
  });
  it("removes a separately constructed grant by ID without deleting the group", async () => {
    host.permissions.set({
      ...initial,
      userPermissions: [{ user, role: "viewer" }],
      groupPermissions: [{ group: everyone, role: "viewer" }],
    });
    api.request.mockResolvedValue({
      data: { ...initial, userPermissions: [{ user, role: "viewer" }] },
      etag: '"next"',
    });
    await host.remove({
      node: { "@id": "everyone" },
      kind: "group",
      role: "viewer",
    });
    expect(host.grants.map((g) => g.node["@id"])).toEqual(["user"]);
    expect(host.options.map((p) => p.id)).toContain("everyone");
    expect(defined(api.request.mock.calls[0], "request call 0")[1]).toBe("PUT");
    expect(host.notice()).toBe("Permissions saved.");
  });
  it("clears the previous resource's grants and choices while a new read is pending", async () => {
    api.report.mockReturnValue(new Promise(() => {}));
    host.resource = { ...resource, "@id": "next", "schema:name": "Next" };
    void host.load();
    expect(host.permissions()).toBeNull();
    expect(host.current()).toBeNull();
    expect(host.options).toEqual([]);
    expect(host.busy()).toBe(true);
    expect(host.title(host.resource)).toBe("Next");
  });
  it("ignores old report responses after a subsequent load", async () => {
    const report = deferredCall<{ data: unknown }>("report");
    api.report.mockImplementationOnce(report.answer);
    const previous = host.load();
    const next = { ...resource, "@id": "next" };
    host.resource = next;
    api.report.mockResolvedValueOnce({ data: next });
    await host.load();
    report.resolve({ data: resource });
    await previous;
    expect(host.current()?.["@id"]).toBe("next");
  });
  it("reads no users when it opens, for a person who may give a role to one", async () => {
    await host.load();
    expect(host.canManage).toBe(true);
    expect(api.request.mock.calls.map(([path]) => path)).toEqual([
      "/templates/artifact/permissions",
      "https://groups.example/groups?limit=500",
    ]);
  });
  it("offers neither the owner nor anyone who has a role", async () => {
    expect(await search("o")).toEqual([{ id: "user", name: "Other", label: "Other" }]);
    host.permissions.set({ ...initial, userPermissions: [{ user, role: "viewer" }] });
    expect(await search("o")).toEqual([]);
    host.selectPerson("user");
    expect(host.selectedPerson).toBeUndefined();
    api.request.mockClear();
    await host.add();
    expect(api.request).not.toHaveBeenCalled();
  });
  it("keeps a chosen user through a reload until they have a role", async () => {
    host.selectPerson("user");
    await host.load();
    expect(host.selectedPerson).toEqual({ ...user, kind: "user" });
    api.request.mockResolvedValueOnce({
      data: { ...initial, userPermissions: [{ user, role: "viewer" }] },
      etag: '"2"',
    });
    await host.load();
    expect(host.personId).toBe("");
  });
  it("does not update a destroyed dialog when a late read completes", async () => {
    const report = deferredCall<{ data: unknown }>("report");
    api.report.mockImplementationOnce(report.answer);
    const loading = host.load();
    host.ngOnDestroy();
    report.resolve({ data: resource });
    await loading;
    expect(host.permissions()).toBeNull();
    expect(host.current()).toBeNull();
  });
  it("closes and refreshes the workspace after ownership transfer even if the former owner loses access", async () => {
    host.permissions.set({
      ...initial,
      userPermissions: [{ user, role: "viewer" }],
    });
    const closed = vi.spyOn(host.closed, "emit");
    api.request.mockResolvedValue({
      data: { ...initial, owner: user },
      etag: '"next"',
    });
    api.report.mockRejectedValue(new HttpError(403, "No longer accessible"));
    await host.transfer(defined(host.grants[0], "grant 0"));
    expect(closed).toHaveBeenCalledWith("Ownership transferred to Other.");
    expect(host.canManage).toBe(false);
    expect(host.busy()).toBe(false);
  });
  it("permits transfer only to a directly granted user, never a directory-only user", async () => {
    await host.transfer({ node: user, kind: "user", role: "viewer" });
    expect(api.request).not.toHaveBeenCalled();
    expect(TestBed.inject(Confirmation).confirm).not.toHaveBeenCalled();
  });
  it("waits for a grant save before another role change, removal, or transfer", async () => {
    host.permissions.set({
      ...initial,
      userPermissions: [{ user, role: "viewer" }],
      groupPermissions: [{ group: everyone, role: "viewer" }],
    });
    const u = defined(host.grants[0], "grant 0");
    const g = defined(host.grants[1], "grant 1");
    const removal = deferredCall<Reply>("removal request");
    api.request.mockImplementationOnce(removal.answer);
    const pending = host.remove(g);
    await vi.waitFor(() => expect(api.request).toHaveBeenCalledTimes(1));
    vi.mocked(TestBed.inject(Confirmation).confirm).mockClear();
    await host.remove(u);
    await host.changeRole(u, "manager");
    await host.transfer(u);
    expect(api.request).toHaveBeenCalledTimes(1);
    expect(TestBed.inject(Confirmation).confirm).not.toHaveBeenCalled();
    expect(host.grants).toHaveLength(2);
    removal.resolve({
      data: { ...initial, userPermissions: [{ user, role: "viewer" }] },
      etag: '"next"',
    });
    await pending;
    api.request.mockResolvedValue({ data: initial, etag: '"last"' });
    await host.remove(u);
    expect(api.request).toHaveBeenCalledTimes(2);
    expect(host.notice()).toBe("Permissions saved.");
  });
  it("names the user or group and the resource when it asks to remove a direct role", async () => {
    host.permissions.set({
      ...initial,
      userPermissions: [{ user, role: "editor" }],
      groupPermissions: [{ group: everyone, role: "viewer" }],
    });
    const before = host.permissions();
    const confirm = vi
      .mocked(TestBed.inject(Confirmation).confirm)
      .mockResolvedValue(false);
    await host.remove(defined(host.grants[0], "grant 0"));
    await host.remove(defined(host.grants[1], "grant 1"));
    expect(confirm.mock.calls).toEqual([
      [
        "Remove the direct role for Other on “Template”?",
        "permissions",
        "delete",
      ],
      [
        "Remove the direct role for group “Everyone” on “Template”?",
        "permissions",
        "delete",
      ],
    ]);
    expect(api.request).not.toHaveBeenCalled();
    expect(host.permissions()).toBe(before);
    expect(host.notice()).toBe("");
    expect(host.busy()).toBe(false);
  });
  it("removes a direct role only once the removal is confirmed", async () => {
    host.permissions.set({
      ...initial,
      userPermissions: [{ user, role: "viewer" }],
    });
    api.request.mockResolvedValue({ data: initial, etag: '"revision-2"' });
    await host.remove(defined(host.grants[0], "grant 0"));
    expect(TestBed.inject(Confirmation).confirm).toHaveBeenCalledTimes(1);
    expect(api.request).toHaveBeenCalledWith(
      "/templates/artifact/permissions",
      "PUT",
      { owner: { "@id": "owner" }, userPermissions: [], groupPermissions: [] },
      '"revision-1"',
    );
    expect(host.grants).toEqual([]);
    expect(host.notice()).toBe("Permissions saved.");
  });
  it("blocks grant writes while ownership is being transferred", async () => {
    host.permissions.set({
      ...initial,
      userPermissions: [{ user, role: "viewer" }],
      groupPermissions: [{ group: everyone, role: "viewer" }],
    });
    const u = defined(host.grants[0], "grant 0");
    const g = defined(host.grants[1], "grant 1");
    api.request.mockReturnValue(new Promise(() => {}));
    void host.transfer(u);
    await Promise.resolve();
    await host.remove(g);
    await host.changeRole(u, "editor");
    expect(api.request).toHaveBeenCalledTimes(1);
    expect(defined(api.request.mock.calls[0], "request call 0")[0]).toBe(
      "/templates/artifact/permissions",
    );
    expect(host.grants).toHaveLength(2);
  });
  it("rechecks ownership confirmation if a grant write has begun or the resource changed", async () => {
    host.permissions.set({
      ...initial,
      userPermissions: [{ user, role: "viewer" }],
      groupPermissions: [{ group: everyone, role: "viewer" }],
    });
    const u = defined(host.grants[0], "grant 0");
    const g = defined(host.grants[1], "grant 1");
    api.request.mockReturnValue(new Promise(() => {}));
    vi.mocked(TestBed.inject(Confirmation).confirm).mockImplementationOnce(
      async () => {
        void host.remove(g);
        return true;
      },
    );
    await host.transfer(u);
    expect(api.request).toHaveBeenCalledTimes(1);
    expect(defined(api.request.mock.calls[0], "request call 0")[1]).toBe("PUT");
  });
  it("waits for the recovery read after a rejected grant save", async () => {
    host.permissions.set({
      ...initial,
      userPermissions: [{ user, role: "viewer" }],
    });
    const grant = defined(host.grants[0], "grant 0");
    api.request.mockRejectedValueOnce(new HttpError(412, "Changed"));
    await host.remove(grant);
    await host.changeRole(grant, "editor");
    expect(api.request).toHaveBeenCalledTimes(1);
    const report = deferredCall<{ data: unknown }>("report");
    api.report.mockImplementationOnce(report.answer);
    api.request
      .mockResolvedValueOnce({
        data: { ...initial, userPermissions: [{ user, role: "viewer" }] },
        etag: '"reloaded"',
      })
      .mockResolvedValueOnce({ data: { groups: [everyone] } });
    const recovery = host.load();
    await host.remove(grant);
    expect(api.request).toHaveBeenCalledTimes(3);
    report.resolve({ data: resource });
    await recovery;
    api.request.mockResolvedValueOnce({ data: initial, etag: '"next"' });
    await host.remove(grant);
    expect(api.request.mock.calls.at(-1)?.[3]).toBe('"reloaded"');
  });
  it("narrows whole user and group extracts and keeps the next ACL revision", async () => {
    const richUser = { ...user, email: "private@example.org" };
    const richGroup = { ...everyone, "schema:description": "All users" };
    const richOwner = { ...owner, email: "owner@example.org" };
    host.permissions.set({
      ...initial,
      owner: richOwner,
      userPermissions: [{ user: richUser, role: "viewer" }],
      groupPermissions: [{ group: richGroup, role: "viewer" }],
    });
    api.request.mockResolvedValue({
      data: {
        ...initial,
        userPermissions: [{ user, role: "editor" }],
        groupPermissions: [{ group: everyone, role: "viewer" }],
      },
      etag: '"next"',
    });
    await host.changeRole(defined(host.grants[0], "grant 0"), "editor");
    expect(defined(api.request.mock.calls[0], "request call 0")[2]).toEqual({
      owner: { "@id": "owner" },
      userPermissions: [{ user: { "@id": "user" }, role: "editor" }],
      groupPermissions: [{ group: { "@id": "everyone" }, role: "viewer" }],
    });
    expect(host.notice()).toBe("Permissions saved.");
    await host.remove(defined(host.grants[0], "grant 0"));
    expect(defined(api.request.mock.calls[1], "request call 1")[3]).toBe('"next"');
  });
  it("uses capabilities, not editor/manager/owner labels, to authorize each operation", () => {
    for (const role of ["viewer", "editor", "manager"]) {
      host.current.set({
        ...resource,
        currentUserPermissions: {
          role,
          owner: true,
          capabilities: ["readResource", "updateResource"],
        },
      });
      expect(host.canManage).toBe(false);
      expect(host.canTransfer).toBe(false);
    }
    host.current.set({
      ...resource,
      currentUserPermissions: { capabilities: ["manageGrants"] },
    });
    expect(host.canManage).toBe(true);
    expect(host.canTransfer).toBe(false);
  });
  // 0 is a request that met no answer, 200 an acknowledgement nobody could read, 408 a timeout:
  // like a 5xx, each may have been written, so none may be reported as not saved.
  const uncertain = [0, 200, 408, 500, 503];
  const descriptions = {
    add: "Add Everyone as Viewer",
    role: "Set Other to Editor",
    remove: "Remove direct role for Other",
    transfer: "Transfer ownership to Other",
  };
  for (const status of [0, 200, 400, 401, 403, 404, 408, 409, 412, 422, 428, 500, 503]) {
    for (const action of ["add", "role", "remove", "transfer"] as const) {
      it(`${action}: HTTP ${status} preserves state and requires the appropriate recovery`, async () => {
        const permissions = {
          ...initial,
          userPermissions: [{ user, role: "viewer" }],
        };
        host.permissions.set(permissions);
        host.selectPerson("everyone");
        const run = () =>
          action === "add"
            ? host.add()
            : action === "role"
              ? host.changeRole(defined(host.grants[0], "grant 0"), "editor")
              : action === "remove"
                ? host.remove(defined(host.grants[0], "grant 0"))
                : host.transfer(defined(host.grants[0], "grant 0"));
        api.request.mockRejectedValue(new HttpError(status, "Rejected"));
        await run();
        expect(host.permissions()).toBe(permissions);
        expect(host.busy()).toBe(false);
        expect(host.error()).toBe(
          status === 412
            ? en.Permissions.Changed
            : status === 404
              ? en.Permissions.Missing
              : status >= 500
                ? en.Permissions.ServerProblem.replace("{{status}}", String(status))
                : "Rejected",
        );
        expect(host.failedChange()).toBe(
          uncertain.includes(status) ? "" : descriptions[action],
        );
        expect(host.stale()).toBe(![400, 422].includes(status));
        await run();
        expect(api.request).toHaveBeenCalledTimes(
          [400, 422].includes(status) ? 2 : 1,
        );
        api.request.mockImplementation(async (path: string) =>
          path.endsWith("/groups?limit=500")
            ? { data: { groups: [everyone] } }
            : { data: initial, etag: '"fresh"' },
        );
        await host.load();
        expect(host.stale()).toBe(false);
        expect(host.error()).toBe("");
        expect(host.failedChange()).toBe("");
        expect(host.etag).toBe('"fresh"');
      });
    }
  }
  for (const boundary of ["permissions", "groups", "report"]) {
    for (const bad of [null, {}, [], { "@id": "wrong" }]) {
      it(`rejects malformed ${boundary}: ${JSON.stringify(bad)} atomically and recovers`, async () => {
        const original = defined(api.request.getMockImplementation(), "server");
        if (boundary === "report")
          api.report.mockResolvedValueOnce({ data: bad });
        else
          api.request.mockImplementation(async (path: string) => {
            if (
              (boundary === "groups" && path.endsWith("/groups?limit=500")) ||
              (boundary === "permissions" && path.endsWith("/permissions"))
            )
              return { data: bad };
            return original(path);
          });
        await host.load();
        expect(host.current()).toBeNull();
        expect(host.permissions()).toBeNull();
        expect(host.canManage).toBe(false);
        expect(host.error()).toContain("incomplete");
        api.request.mockImplementation(original);
        await host.load();
        expect(host.error()).toBe("");
        expect(host.canManage).toBe(true);
      });
    }
  }
  for (const transition of ["reload", "destroy", "write"]) {
    it(`ownership confirmation cannot survive ${transition}`, async () => {
      host.permissions.set({
        ...initial,
        userPermissions: [{ user, role: "viewer" }],
      });
      const decision = deferredCall<boolean>("confirmation");
      vi.mocked(TestBed.inject(Confirmation).confirm).mockImplementationOnce(decision.answer);
      const transfer = host.transfer(defined(host.grants[0], "grant 0"));
      if (transition === "reload") await host.load();
      else if (transition === "destroy") host.ngOnDestroy();
      else {
        api.request.mockRejectedValueOnce(new HttpError(400, "Rejected"));
        await host.changeRole(defined(host.grants[0], "grant 0"), "editor");
      }
      decision.resolve(true);
      await transfer;
      expect(
        api.request.mock.calls.some(
          (call) => call[0] === "/templates/artifact/permissions" && call[1] === "PATCH",
        ),
      ).toBe(false);
    });
  }
  for (const transition of ["reload", "destroy", "write"]) {
    it(`removal confirmation cannot survive ${transition}`, async () => {
      host.permissions.set({
        ...initial,
        userPermissions: [{ user, role: "viewer" }],
      });
      const decision = deferredCall<boolean>("confirmation");
      vi.mocked(TestBed.inject(Confirmation).confirm).mockImplementationOnce(decision.answer);
      const removal = host.remove(defined(host.grants[0], "grant 0"));
      if (transition === "reload") await host.load();
      else if (transition === "destroy") host.ngOnDestroy();
      else {
        api.request.mockRejectedValueOnce(new HttpError(400, "Rejected"));
        await host.changeRole(defined(host.grants[0], "grant 0"), "editor");
      }
      api.request.mockClear();
      decision.resolve(true);
      await removal;
      expect(api.request).not.toHaveBeenCalled();
    });
  }
  for (const response of [
    null,
    {},
    { ...initial, userPermissions: [{ user, role: "owner" }] },
  ]) {
    it(`blocks another mutation after malformed write acknowledgement: ${JSON.stringify(response)}`, async () => {
      host.selectPerson("user");
      api.request.mockResolvedValue({ data: response, etag: '"next"' });
      await host.add();
      expect(host.permissions()).toEqual(initial);
      expect(host.stale()).toBe(true);
      await host.add();
      expect(api.request).toHaveBeenCalledTimes(1);
    });
  }
  const other: Principal = { "@id": "other", firstName: "Ann" };
  const manager = { capabilities: ["readResource", "manageGrants"] };
  const confirmation = () => vi.mocked(TestBed.inject(Confirmation).confirm);
  const own = () => defined(host.grants.find((g) => g.node["@id"] === "owner"), "own role");
  /** A person with a direct Manager role, on something another person owns. */
  const asManager = () => {
    host.current.set({ ...resource, currentUserPermissions: manager });
    host.permissions.set({
      owner: other,
      userPermissions: [{ user: owner, role: "manager" }, { user, role: "viewer" }],
      groupPermissions: [],
    });
  };
  it("lists people and groups together by name, whatever order the server gives", () => {
    const named = (id: string, name: string) => ({ "@id": id, "schema:name": name });
    host.permissions.set({
      ...initial,
      userPermissions: [{ user: named("u10", "User 10"), role: "viewer" }, { user: named("u2", "User 2"), role: "viewer" }],
      groupPermissions: [{ group: named("g", "Research"), role: "viewer" }, { group: named("a", "álmos"), role: "viewer" }],
    });
    expect(host.grantRows().map((row) => row.name)).toEqual(["álmos", "Research", "User 2", "User 10"]);
  });
  it("tells apart people with one name by their email address, in the table and in each question", async () => {
    const twin = (id: string, email?: string) => ({ "@id": id, firstName: "Kim", lastName: "Lee", email });
    host.permissions.set({
      owner: twin("k1", "k1@example.org"),
      userPermissions: [{ user: twin("k2", "k2@example.org"), role: "viewer" }, { user: { ...user, email: "o@example.org" }, role: "viewer" }],
      groupPermissions: [{ group: { "@id": "kg", "schema:name": "Kim Lee" }, role: "viewer" }],
    });
    expect(host.fullName(defined(host.permissions(), "permissions").owner)).toBe("Kim Lee (k1@example.org)");
    const rows = host.grantRows();
    expect(rows.map((row) => [row.shownName, row.email])).toEqual([["Kim Lee", ""], ["Kim Lee", "k2@example.org"], ["Other", ""]]);
    const second = defined(rows[1], "the second Kim Lee");
    expect(second.removeAria).toBe("Remove direct role for Kim Lee (k2@example.org)");
    confirmation().mockResolvedValue(false);
    await host.remove(second.grant);
    await host.transfer(second.grant);
    expect(confirmation().mock.calls.map(([text]) => text.split("?")[0])).toEqual([
      "Remove the direct role for Kim Lee (k2@example.org) on “Template”",
      "Make Kim Lee (k2@example.org) the owner of “Template”",
    ]);
  });
  it("asks before it closes over someone chosen but not added", async () => {
    const closed = vi.spyOn(host.closed, "emit");
    host.selectPerson("user");
    host.role = "editor";
    confirmation().mockResolvedValueOnce(false);
    await host.close();
    expect(confirmation()).toHaveBeenLastCalledWith("Close without adding Other as Editor?", "permissions", "");
    expect(closed).not.toHaveBeenCalled();
    expect([host.personId, host.role]).toEqual(["user", "editor"]);
    await host.close();
    expect(closed).toHaveBeenCalledExactlyOnceWith();
    confirmation().mockClear();
    host.selectPerson("");
    await host.close();
    expect(confirmation()).not.toHaveBeenCalled();
    expect(closed).toHaveBeenCalledTimes(2);
  });
  it("closes while the permissions are read, and not while a change is saved", async () => {
    const closed = vi.spyOn(host.closed, "emit");
    const read = deferredCall<Reply>("permissions request");
    api.request.mockImplementationOnce(read.answer);
    const loading = host.load();
    expect(host.busy()).toBe(true);
    await host.close();
    expect(closed).toHaveBeenCalledOnce();
    read.resolve({ data: structuredClone(initial), etag: '"revision-1"' });
    await loading;
    const save = deferredCall<Reply>("save");
    api.request.mockImplementationOnce(save.answer);
    host.selectPerson("user");
    const adding = host.add();
    await host.close();
    expect(closed).toHaveBeenCalledOnce();
    save.resolve({ data: { ...initial, userPermissions: [{ user, role: "viewer" }] }, etag: '"next"' });
    await adding;
    await host.close();
    expect(closed).toHaveBeenCalledTimes(2);
  });
  it("can be closed once a save has gone ten seconds without an answer, and says that it was not finished", async () => {
    const closed = vi.spyOn(host.closedUnfinished, "emit");
    vi.useFakeTimers();
    try {
      api.request.mockImplementationOnce(() => new Promise(() => {}));
      host.selectPerson("user");
      void host.add();
      vi.advanceTimersByTime(overdueSave - 1);
      expect(host.overdue()).toBe(false);
      await host.close();
      expect(closed).not.toHaveBeenCalled();
      vi.advanceTimersByTime(1);
      expect(host.overdue()).toBe(true);
      await host.close();
      // The person being added is not one chosen and forgotten, so nothing is asked about them.
      expect(confirmation()).not.toHaveBeenCalled();
      expect(closed).toHaveBeenCalledExactlyOnceWith(
        "A change to “Template” was still being saved. Open its permissions again to check it.",
      );
    } finally {
      vi.useRealTimers();
    }
  });
  it("is no longer overdue once a late answer comes", async () => {
    vi.useFakeTimers();
    try {
      const save = deferredCall<Reply>("save");
      api.request.mockImplementationOnce(save.answer);
      host.selectPerson("user");
      const adding = host.add();
      vi.advanceTimersByTime(overdueSave);
      save.resolve({ data: { ...initial, userPermissions: [{ user, role: "viewer" }] }, etag: '"next"' });
      await adding;
      expect([host.overdue(), host.slow(), host.notice()]).toEqual([false, false, "Permissions saved."]);
    } finally {
      vi.useRealTimers();
    }
  });
  describe("in folders", () => {
    const folder = (id: string, more: Partial<Resource> = {}): Resource => ({
      "@id": id, resourceType: "folder", "schema:name": id, activeUserCanRead: true, ...more,
    });
    const within = (...folders: Resource[]) => ({ ...resource, pathInfo: [...folders, resource] });
    /** What each folder's permissions are answered with, by its identifier. */
    async function open(report: Resource, folders: Record<string, () => unknown> = {}) {
      Object.assign(api, { path: (r: Resource) => "/" + r["@id"] });
      api.report.mockResolvedValue({ data: report });
      api.request.mockImplementation(async (path) => {
        if (path.endsWith("/groups?limit=500")) return { data: { groups: [everyone] } };
        const id = path.split("/")[1] ?? "";
        if (id !== "artifact") return { data: await defined(folders[id], "a folder that is read: " + id)() };
        return { data: structuredClone(initial), etag: '"revision-1"' };
      });
      await host.load();
      return host.inheritedRows().map((row) => [row.name, row.role, row.from]);
    }
    const gives = (role: string, more: Partial<Permissions> = {}) => () => ({
      ...initial, userPermissions: [{ user, role }], ...more,
    });

    it("lists the roles that come from each, the nearest first, and reads none of the system's", async () => {
      const report = within(folder("/", { isRoot: true, activeUserCanRead: false }), folder("Users", { isSystem: true }), folder("Home"), folder("Trials"));
      const special = { groupPermissions: [{ group: { "@id": "everyone", "schema:name": "everyone" }, role: "viewer" }] };
      expect(await open(report, { Home: gives("editor"), Trials: gives("editor", special) })).toEqual([
        ["Everyone", "Viewer", "From Trials"], ["Other", "Editor", "From Trials"],
      ]);
      expect(host.rolesHidden()).toBe(false);
      // Someone with a role from a folder can still be given one here.
      expect(host.options.map((o) => o.id)).toEqual(["everyone"]);
    });
    it("says that roles are not shown for a folder that cannot be opened, and asks for none of them", async () => {
      expect(await open(within(folder("Home", { activeUserCanRead: false }), folder("Trials")), { Trials: gives("viewer") })).toEqual([
        ["Other", "Viewer", "From Trials"],
      ]);
      expect(host.rolesHidden()).toBe(true);
      await open(within(folder("Trials")), { Trials: gives("viewer") });
      expect(host.rolesHidden()).toBe(false);
    });
    it.each([403, 404])("treats a folder refused with %i since the report as one that cannot be opened", async (status) => {
      const refuse = () => { throw new HttpError(status, "Refused"); };
      expect(await open(within(folder("Trials")), { Trials: refuse })).toEqual([]);
      expect([host.rolesHidden(), host.error(), host.canManage]).toEqual([true, "", true]);
    });
    it("asks for a reload when a folder's roles cannot be read, rather than leave them out", async () => {
      const refuse = () => { throw new HttpError(503, "Down"); };
      expect(await open(within(folder("Trials")), { Trials: refuse })).toEqual([]);
      expect(host.permissions()).toBeNull();
      expect(host.error()).toContain("(503)");
      await open(within(folder("Trials")), { Trials: () => ({ owner }) });
      expect(host.error()).toBe(en.Permissions.InvalidResponse);
    });
    it("tells apart people with one name when one has a role from a folder", async () => {
      const twin = (id: string) => ({ "@id": id, firstName: "Kim", lastName: "Lee", email: id + "@example.org" });
      await open(within(folder("Trials")), {
        Trials: () => ({ owner: twin("k1"), userPermissions: [{ user: twin("k2"), role: "viewer" }], groupPermissions: [] }),
      });
      expect(host.inheritedRows().map((row) => [row.shownName, row.email])).toEqual([
        ["Kim Lee", "k1@example.org"], ["Kim Lee", "k2@example.org"],
      ]);
    });
  });
  it("shows the role being saved, says so once the save is slow, and goes back when it is refused", async () => {
    host.permissions.set({ ...initial, userPermissions: [{ user, role: "viewer" }] });
    const shown = () => defined(host.grantRows()[0], "row").role;
    vi.useFakeTimers();
    try {
      const save = deferredCall<Reply>("save");
      api.request.mockImplementationOnce(save.answer);
      const change = host.changeRole(defined(host.grants[0], "grant 0"), "manager");
      expect([shown(), host.slow()]).toEqual(["manager", false]);
      vi.advanceTimersByTime(400);
      expect(host.slow()).toBe(true);
      save.reject(new HttpError(422, "Refused"));
      await change;
      expect([shown(), host.slow(), host.error()]).toEqual(["viewer", false, "Refused"]);
    } finally {
      vi.useRealTimers();
    }
  });
  it("asks before someone gives up their own Manager role, and for nobody else's", async () => {
    asManager();
    confirmation().mockResolvedValueOnce(false);
    await host.changeRole(own(), "viewer");
    expect(confirmation().mock.calls).toEqual([
      ["Change your own role on “Template” to Viewer? You may not be able to change it back.", "permissions", ""],
    ]);
    expect(api.request).not.toHaveBeenCalled();
    confirmation().mockClear();
    api.request.mockRejectedValue(new HttpError(422, "Refused"));
    await host.changeRole(defined(host.grants[1], "another's role"), "editor");
    expect(confirmation()).not.toHaveBeenCalled();
    await host.changeRole(own(), "editor");
    expect(api.request).toHaveBeenCalledTimes(2);
  });
  it("says that a role to remove is the person's own, and closes when their access ends with it", async () => {
    asManager();
    const closed = vi.spyOn(host.closed, "emit");
    api.request.mockResolvedValue({
      data: { owner: other, userPermissions: [{ user, role: "viewer" }], groupPermissions: [] },
      etag: '"next"',
    });
    api.report.mockRejectedValue(new HttpError(403, "You do not have the required capability on the resource"));
    await host.remove(own());
    expect(confirmation().mock.calls[0]?.[0]).toBe(
      "Remove your own direct role on “Template”? You may lose access to it. Only its owner or another manager can give the role back.",
    );
    expect(host.error()).toBe("");
    expect(closed).toHaveBeenCalledExactlyOnceWith("Permissions saved. You no longer have access to “Template”.");
  });
  it("stays open when the person keeps access some other way", async () => {
    asManager();
    const closed = vi.spyOn(host.closed, "emit");
    api.request.mockResolvedValue({
      data: { owner: other, userPermissions: [{ user, role: "viewer" }], groupPermissions: [] },
      etag: '"next"',
    });
    api.report.mockResolvedValue({ data: { ...resource, currentUserPermissions: { role: "viewer", capabilities: ["readResource"] } } });
    await host.remove(own());
    expect(closed).not.toHaveBeenCalled();
    expect(host.callerAccessMessage).toBe("Your role: Viewer.");
  });
  it("says who may transfer ownership to someone who may not", () => {
    expect([host.ownerHelp(false), host.ownerHelp(true)]).toEqual(["Permissions.MakeUserOwner", "Permissions.GroupCannotOwn"]);
    host.current.set({ ...resource, currentUserPermissions: manager });
    expect([host.ownerHelp(false), host.ownerHelp(true)]).toEqual(["Permissions.OnlyOwnerTransfers", "Permissions.GroupCannotOwn"]);
  });
  it("says that what a folder contains keeps its owners when the folder is given away", async () => {
    host.resource = { ...resource, "@id": "folder", resourceType: "folder" };
    api.report.mockImplementation(async (r) => ({ data: r }));
    await vi.waitFor(() => expect(host.busy()).toBe(false));
    host.permissions.set({ ...initial, userPermissions: [{ user, role: "viewer" }] });
    host.current.set({ ...resource, "@id": "folder", resourceType: "folder" });
    confirmation().mockResolvedValueOnce(false);
    await host.transfer(defined(host.grants[0], "grant 0"));
    expect(confirmation().mock.calls[0]?.[0]).toContain("What it contains keeps its present owners.");
  });
  it("says which version of an artifact it is for, and nothing for one without versions", () => {
    expect(host.version()).toBeNull();
    host.resource = { ...resource, "pav:version": "2.0.0", "bibo:status": "bibo:draft" };
    expect(host.version()).toEqual({ number: "2.0.0", status: "Draft", language: null });
    host.resource = { ...resource, resourceType: "instance", "pav:version": "2.0.0" };
    expect(host.version()).toBeNull();
  });
  it("keeps someone picked while the last addition is saved", async () => {
    await search("O");
    host.selectPerson("user");
    const save = deferredCall<Reply>("save");
    api.request.mockImplementationOnce(save.answer);
    const adding = host.add();
    host.selectPerson("everyone");
    save.resolve({ data: { ...initial, userPermissions: [{ user, role: "viewer" }] }, etag: '"next"' });
    await adding;
    expect(host.personId).toBe("everyone");
    expect(host.selectedPerson?.kind).toBe("group");
  });
  it("does not ask to discard a picked principal when permissions are stale", async () => {
    host.selectPerson("user");
    host.stale.set(true);
    const closed = vi.spyOn(host.closed, "emit");
    await host.close();
    expect(confirmation()).not.toHaveBeenCalled();
    expect(closed).toHaveBeenCalledOnce();
  });
  it("does not let a reload overlap a pending grant write", async () => {
    host.selectPerson("user");
    const addition = deferredCall<Reply>("addition request");
    api.request.mockImplementationOnce(addition.answer);
    const adding = host.add();
    await host.load();
    expect(api.request).toHaveBeenCalledTimes(1);
    addition.resolve({
      data: { ...initial, userPermissions: [{ user, role: "viewer" }] },
      etag: '"next"',
    });
    await adding;
    expect(host.grants).toHaveLength(1);
  });
});
