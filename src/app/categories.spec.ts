import { TestBed } from "@angular/core/testing";
import { afterEach, describe, expect, it, vi } from "vitest";
import { defined } from "../testing/defined";
import { host as rendered } from "../testing/host";
import { Backend, HttpError } from "./backend.service";
import { Categories } from "./categories";
import { CategoryAccess } from "./category-access";
import { CategoryNode, findCategory } from "./category";
import { Confirmation } from "./confirmation";
import { Permissions } from "./permissions-dialog";

const manager = [
  "readCategory", "attachCategory", "detachCategory", "updateCategory",
  "createChildCategory", "deleteCategory", "manageGrants", "transferOwnership",
];
const node = (id: string, name: string, capabilities: string[], children: CategoryNode[] = []): CategoryNode => ({
  "@id": id,
  "schema:name": name,
  "schema:description": "",
  currentUserPermissions: { capabilities },
  children,
});
const tree = (biology = manager) =>
  node("root", "CEDAR", ["readCategory"], [
    node("biology", "Biology", biology, [node("assay", "Assay", biology)]),
    node("archive", "Archive", ["readCategory"]),
  ]);
const everyone = { "@id": "everyone", "schema:name": "Everyone", specialGroup: "everybody" };
const team = { "@id": "team", "schema:name": "Team" };
const users = [{ "@id": "ann", firstName: "Ann" }, { "@id": "bob", firstName: "Bob" }];

/** A server that answers from `state`, unless `state.answer` answers first. */
function server(root = tree()) {
  const state = {
    root,
    permissions: { owner: { "@id": "ann" }, userPermissions: [], groupPermissions: [] } as Permissions,
    etag: '"1"' as string | null,
    answer: undefined as ((path: string, method: string, body?: unknown) => unknown) | undefined,
  };
  const request = vi.fn(async (path: string, method?: string, body?: unknown, _etag?: string | null) => {
    const data: unknown = await state.answer?.(path, method ?? "GET", body);
    if (data !== undefined) return { data, etag: state.etag };
    if (path === "/categories/tree") return { data: structuredClone(state.root), etag: null };
    if (path.includes("/groups?")) return { data: { groups: [everyone, team] }, etag: null };
    if (path.startsWith("/users?")) return { data: { users }, etag: null };
    if (path.endsWith("/permissions")) return { data: state.permissions, etag: state.etag };
    const id = decodeURIComponent(path.replace("/categories/", ""));
    return { data: findCategory(state.root, id)?.node, etag: state.etag };
  });
  const sent = () => request.mock.calls.filter(([, method]) => method && method !== "GET");
  return { state, request, sent };
}
type Server = ReturnType<typeof server>;
const provide = ({ request }: Server) => {
  TestBed.configureTestingModule({
    providers: [{
      provide: Backend,
      useValue: {
        request,
        init: async () => true,
        config: { groupRestAPI: "https://group.example", resourceRestAPI: "https://resource.example" },
      },
    }],
  });
  return vi.spyOn(TestBed.inject(Confirmation), "confirm").mockResolvedValue(true);
};
afterEach(() => vi.restoreAllMocks());

describe("the categories page", () => {
  async function page(from = server(), select = "biology") {
    // The page's behavior alone. The browser tests cover what it renders.
    TestBed.overrideComponent(Categories, { set: { template: "", imports: [] } });
    const confirm = provide(from);
    const host = TestBed.createComponent(Categories).componentInstance;
    await host.reload();
    if (select) await host.select(select);
    return { ...from, host, confirm };
  }

  it("reads everyone's groups and no users", async () => {
    const { host, request } = await page();
    expect(request.mock.calls.filter(([path]) => path.startsWith("/users"))).toEqual([]);
    expect(host.groups()).toEqual([everyone, team]);
    expect(host.error()).toBe("");
  });

  it("saves a changed name and description against the revision it read", async () => {
    const { host, sent, state } = await page();
    await host.save();
    expect(sent()).toEqual([]);
    host.name.set("  Life sciences ");
    host.description.set("Living things");
    state.answer = (_path, method) => {
      if (method !== "PATCH") return undefined;
      Object.assign(defined(findCategory(state.root, "biology")).node, {
        "schema:name": "Life sciences", "schema:description": "Living things",
      });
      state.etag = '"2"';
      return {};
    };
    await host.save();
    expect(sent()).toEqual([[
      "/categories/biology", "PATCH",
      { "schema:name": "Life sciences", "schema:description": "Living things", attachable: true }, '"1"',
    ]]);
    expect([host.name(), host.dirty(), host.error()]).toEqual(["Life sciences", false, ""]);
    host.name.set("Life");
    await host.save();
    expect(sent().at(-1)?.[3]).toBe('"2"');
  });

  it("keeps what was typed when someone else changed the category, and asks for a reload", async () => {
    const { host, state, sent } = await page();
    host.name.set("Mine");
    state.answer = (_path, method) => {
      if (method === "PATCH") throw new HttpError(412, "Changed");
      return undefined;
    };
    await host.save();
    expect([host.stale(), host.name(), host.notice()]).toEqual([true, "Mine", ""]);
    await host.save();
    expect(sent()).toHaveLength(1);
    defined(findCategory(state.root, "biology")).node["schema:description"] = "Theirs";
    await host.reload();
    expect([host.stale(), host.name(), host.description()]).toEqual([false, "Mine", "Theirs"]);
  });

  it("adds a category beneath the selected one and keeps an unsaved edit of that one", async () => {
    const { host, state, sent } = await page();
    host.description.set("Unsaved");
    host.newName.set(" Genomics ");
    state.answer = (_path, method) => {
      if (method !== "POST") return undefined;
      defined(findCategory(state.root, "biology")).node.children.push(node("genomics", "Genomics", manager));
      return {};
    };
    await host.create();
    expect(sent()[0]?.slice(0, 3)).toEqual([
      "/categories", "POST",
      { "schema:name": "Genomics", "schema:description": "", parentCategoryId: "biology" },
    ]);
    expect([host.selectedId(), host.newName(), host.description()]).toEqual(["biology", "", "Unsaved"]);
    expect(defined(host.selected()).children).toHaveLength(2);
  });

  it("keeps the name typed when the server refuses the new category", async () => {
    const { host, state } = await page();
    host.newName.set("Assay");
    state.answer = (_path, method) => {
      if (method === "POST") throw new HttpError(409, "Already there", "categoryAlreadyPresent");
      return undefined;
    };
    await host.create();
    expect([host.newName(), host.error(), host.stale()]).toEqual(["Assay", "Already there", false]);
  });

  it("deletes only once confirmed, and then selects the category above", async () => {
    const { host, state, sent, confirm } = await page(undefined, "assay");
    confirm.mockResolvedValueOnce(false);
    await host.remove();
    expect(sent()).toEqual([]);
    state.answer = (_path, method) => {
      if (method !== "DELETE") return undefined;
      defined(findCategory(state.root, "biology")).node.children = [];
      return {};
    };
    await host.remove();
    expect(sent()[0]).toEqual(["/categories/assay", "DELETE", undefined, '"1"']);
    expect(host.selectedId()).toBe("biology");
  });

  it("asks for a reload when a change was made and its result could not be read", async () => {
    const { host, state } = await page();
    host.newName.set("Genomics");
    state.answer = (path, method) => {
      if (method === "POST") return {};
      if (path === "/categories/tree") throw new HttpError(503, "Down");
      return undefined;
    };
    await host.create();
    expect(host.stale()).toBe(true);
    state.answer = undefined;
    await host.select("archive");
    expect([host.stale(), host.selectedId(), host.error()]).toEqual([false, "archive", ""]);
  });

  it("reads again what the person may do after a role changed", async () => {
    const { host, state } = await page();
    expect(host.canUpdate()).toBe(true);
    state.root = tree(["readCategory"]);
    await host.accessChanged("Permissions saved.");
    expect([host.canUpdate(), host.canCreate(), host.canDelete()]).toEqual([false, false, false]);
    expect(host.notice()).toBe("Permissions saved.");
  });

  it("changes nothing on a category the person may only read, or without a revision", async () => {
    const { host, state, sent } = await page(undefined, "archive");
    host.name.set("Mine");
    host.newName.set("Child");
    await Promise.all([host.save(), host.create(), host.remove()]);
    expect(sent()).toEqual([]);
    state.etag = null;
    await host.select("biology");
    host.name.set("Mine");
    await host.save();
    expect(sent()).toEqual([]);
    expect(host.stale()).toBe(true);
  });

  it("toggles attachable and reports the matching access state", async () => {
    const { host, sent, state } = await page();
    expect(host.accessState()).toBe("can-attach");
    host.attachable.set(false);
    expect(host.dirty()).toBe(true);
    state.answer = (_path, method) => {
      if (method !== "PATCH") return undefined;
      defined(findCategory(state.root, "biology")).node.attachable = false;
      state.etag = '"2"';
      return {};
    };
    await host.save();
    expect(sent()).toEqual([[
      "/categories/biology", "PATCH",
      { "schema:name": "Biology", "schema:description": "", attachable: false }, '"1"',
    ]]);
    expect(host.accessState()).toBe("grouping");
    await host.select("archive");
    expect(host.accessState()).toBe("cannot-attach");
  });

  it("does not create a top-level root when the user lacks createChildCategory on the anchor root", async () => {
    const restricted = await page();
    expect(restricted.host.canCreateRoot()).toBe(false);
    restricted.host.newRootName.set("CDE");
    await restricted.host.createRoot();
    expect(restricted.sent()).toEqual([]);
  });

  it("creates a top-level root category when allowed on the anchor root", async () => {
    const adminRoot = node("root", "CEDAR", ["readCategory", "createChildCategory"], [
      node("biology", "Biology", manager),
    ]);
    const admin = await page(server(adminRoot), "");
    expect(admin.host.canCreateRoot()).toBe(true);
    admin.host.toggleNewRoot();
    expect(admin.host.newRootOpen()).toBe(true);
    admin.host.newRootName.set("  CDE ");
    admin.host.newRootDescription.set("Common Data Elements");
    admin.host.newRootAttachable.set(false);
    admin.state.answer = (_path, method) => {
      if (method !== "POST") return undefined;
      admin.state.root.children.push({ ...node("cde", "CDE", manager), "schema:description": "Common Data Elements", attachable: false });
      return { "@id": "cde" };
    };
    await admin.host.createRoot();
    expect(admin.sent()[0]?.slice(0, 3)).toEqual([
      "/categories", "POST",
      { "schema:name": "CDE", "schema:description": "Common Data Elements", parentCategoryId: "root", attachable: false },
    ]);
    expect([admin.host.selectedId(), admin.host.newRootOpen(), admin.host.accessState()]).toEqual(["cde", false, "grouping"]);
  });
});

describe("a category's people and groups", () => {
  async function access(from = server(), capabilities = manager) {
    const confirm = provide(from);
    const fixture = TestBed.createComponent(CategoryAccess);
    fixture.componentRef.setInput("category", node("biology", "Biology", capabilities));
    fixture.componentRef.setInput("groups", [team, everyone]);
    const notices: string[] = [];
    fixture.componentInstance.changed.subscribe((notice) => notices.push(notice));
    fixture.detectChanges();
    await vi.waitFor(() => expect(fixture.componentInstance.busy()).toBe(false));
    fixture.detectChanges();
    return { ...from, fixture, confirm, notices, host: fixture.componentInstance };
  }
  /** The users the picker offers for a text. Only a user it has offered can be chosen. */
  const search = (host: CategoryAccess, text: string) =>
    host.findUsers()(text, new AbortController().signal);
  /** Accept whatever is sent, as the server does. */
  const accepting = (from: Server) => {
    from.state.answer = (_path, method, body) => {
      if (method === "PUT") from.state.permissions = { ...from.state.permissions, ...(body as Partial<Permissions>) };
      if (method === "PATCH") from.state.permissions = { ...from.state.permissions, owner: { "@id": "bob" } };
      return undefined;
    };
    return from;
  };

  it("offers Everyone only Classifier, and never offers Viewer to anyone", async () => {
    const { host, sent, notices } = await access(accepting(server()));
    host.pick("team");
    expect(host.rolesFor(host.person())).toEqual(["classifier", "editor", "manager"]);
    host.pick("everyone");
    expect(host.rolesFor(host.person())).toEqual(["classifier"]);
    host.role.set("editor");
    await host.add();
    expect(sent()).toEqual([]);
    host.role.set("classifier");
    await host.add();
    expect(sent()[0]?.slice(1)).toEqual([
      "PUT",
      { userPermissions: [], groupPermissions: [{ group: { "@id": "everyone" }, role: "classifier" }] },
      '"1"',
    ]);
    expect(notices).toEqual(["Permissions saved."]);
    expect(host.personId()).toBe("");
    // The owner and those who have a role already are not offered again.
    expect(host.options().map((o) => o.id)).toEqual(["team"]);
    expect(await search(host, "n")).toEqual([]);
    expect(await search(host, "b")).toEqual([{ id: "bob", label: "Bob" }]);
  });

  it("shows why a search for a user failed", async () => {
    const from = server();
    from.state.answer = (path) => {
      if (path.startsWith("/users?")) throw new HttpError(503, "Search unavailable");
      return undefined;
    };
    const { fixture } = await access(from);
    const el = rendered(fixture);
    const field = defined(el.querySelector<HTMLInputElement>("#category-principal-input"));
    field.value = "Bob";
    field.dispatchEvent(new Event("input"));
    await vi.waitFor(() => {
      fixture.detectChanges();
      expect(el.querySelector('[role="alert"]')?.textContent).toBe("Search unavailable");
    });
    expect(el.textContent).not.toContain("No matches");
  });

  it("shows a Viewer role already stored and keeps it through another change", async () => {
    const from = accepting(server());
    from.state.permissions.groupPermissions = [{ group: { "@id": "everyone" }, role: "viewer" }];
    const { host, sent } = await access(from);
    expect(host.error()).toBe("");
    expect(host.rows()[0]?.roles).toEqual(["viewer", "classifier"]);
    await search(host, "Bob");
    host.pick("bob");
    await host.add();
    expect(sent()[0]?.[2]).toEqual({
      userPermissions: [{ user: { "@id": "bob" }, role: "classifier" }],
      groupPermissions: [{ group: { "@id": "everyone" }, role: "viewer" }],
    });
  });

  it("changes, removes and hands over ownership, asking before the last two", async () => {
    const from = accepting(server());
    from.state.permissions.userPermissions = [{ user: { "@id": "bob" }, role: "classifier" }];
    const { host, sent, confirm, notices } = await access(from);
    await host.changeRole(defined(host.grants()[0]), "manager");
    expect(sent()[0]?.[2]).toMatchObject({ userPermissions: [{ role: "manager" }] });
    confirm.mockResolvedValueOnce(false);
    await host.remove(defined(host.grants()[0]));
    expect(sent()).toHaveLength(1);
    await host.transfer(defined(host.grants()[0]));
    expect(sent()[1]?.slice(1, 3)).toEqual(["PATCH", { newOwnerId: "bob" }]);
    expect(host.permissions()?.owner["@id"]).toBe("bob");
    await host.remove(defined(host.grants()[0]));
    expect(sent()[2]?.[2]).toEqual({ userPermissions: [], groupPermissions: [] });
    expect(confirm).toHaveBeenCalledTimes(3);
    expect(notices).toHaveLength(3);
  });

  it("does not report a save the server answered with other roles", async () => {
    const from = server();
    from.state.answer = (_path, method) => (method === "PUT" ? from.state.permissions : undefined);
    const { host, notices } = await access(from);
    await search(host, "Bob");
    host.pick("bob");
    await host.add();
    expect(notices).toEqual([]);
    expect([host.stale(), host.personId()]).toEqual([true, "bob"]);
    await host.load();
    expect([host.stale(), host.error()]).toEqual([false, ""]);
  });

  it("shows the roles and changes none for someone who may not manage them", async () => {
    const from = server();
    from.state.permissions.groupPermissions = [{ group: { "@id": "team" }, role: "editor" }];
    const { host, sent, fixture } = await access(from, ["readCategory", "attachCategory"]);
    const el = rendered(fixture);
    expect(el.querySelector(".add-controls")).toBeNull();
    expect(el.querySelectorAll(".access-row button")).toHaveLength(0);
    expect(el.querySelectorAll(".access-row select")).toHaveLength(0);
    expect(el.querySelector(".owner-role")?.textContent?.trim()).toBe("Category owner");
    expect(el.querySelector(".readonly-role-text")?.textContent?.trim()).toBe("Editor");
    const table = defined(el.querySelector('[role="table"]'));
    const help = defined(el.querySelector(".role-help"));
    expect(table.compareDocumentPosition(help) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    const grant = defined(host.grants()[0]);
    await host.changeRole(grant, "manager");
    await host.remove(grant);
    await host.transfer(grant);
    expect(sent()).toEqual([]);
  });

  it("does not show one category's roles for the next while they are read", async () => {
    const { host, fixture, request } = await access();
    fixture.componentRef.setInput("category", node("archive", "Archive", ["readCategory"]));
    fixture.detectChanges();
    expect(host.permissions()).toBeNull();
    await vi.waitFor(() => expect(host.busy()).toBe(false));
    expect(request.mock.calls.at(-1)?.[0]).toBe("/categories/archive/permissions");
  });
});
