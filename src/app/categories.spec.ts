import { TestBed } from "@angular/core/testing";
import { Router, provideRouter } from "@angular/router";
import { afterEach, describe, expect, it, vi } from "vitest";
import { defined } from "../testing/defined";
import { host as rendered } from "../testing/host";
import { Backend, HttpError } from "./backend.service";
import { Categories } from "./categories";
import { CategoryAccess, slowReadDelay } from "./category-access";
import { CategoryNode, findCategory } from "./category";
import { Confirmation } from "./confirmation";
import { Permissions, slowSave } from "./permissions-dialog";

const manager = [
  "readCategory", "attachCategory", "detachCategory", "updateCategory",
  "createChildCategory", "deleteCategory", "manageGrants", "transferOwnership",
];
const node = (id: string, name: string, capabilities: string[], children: CategoryNode[] = []): CategoryNode => ({
  "@id": id,
  "schema:name": name,
  "schema:description": "",
  currentUserPermissions: { capabilities, role: capabilities === manager ? "manager" : "viewer", owner: false },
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
    providers: [provideRouter([{ path: "**", children: [] }]), {
      provide: Backend,
      useValue: {
        request,
        init: async () => true,
        profile: { "@id": "me" },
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
      { "schema:name": "Life sciences", "schema:description": "Living things" }, '"1"',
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

  it("keeps the name typed when the server refuses the new category, and sends a corrected one", async () => {
    const { host, state, sent } = await page();
    host.newName.set("Assay");
    state.answer = (_path, method) => {
      if (method === "POST") throw new HttpError(409, "Already there", "uniqueConstraintCollision");
      return undefined;
    };
    await host.create();
    expect([host.newName(), host.error(), host.stale()]).toEqual(["Assay", "Already there", false]);
    // Another name is sent at once, without a reload.
    state.answer = (_path, method) => (method === "POST" ? {} : undefined);
    host.newName.set("Assays");
    await host.create();
    expect(sent().map(([, , body]) => (body as Record<string, unknown>)["schema:name"])).toEqual(["Assay", "Assays"]);
    expect([host.newName(), host.error()]).toEqual(["", ""]);
  });

  it.each([["save", "categoryAlreadyPresent"], ["remove", "categoryCanNotBeDeleted"]] as const)(
    "stays usable when the tree rules out a %s",
    async (action, code) => {
      const { host, state } = await page(undefined, "assay");
      host.name.set("Archive");
      state.answer = (_path, method) => {
        if (method !== "GET") throw new HttpError(409, "Refused", code);
        return undefined;
      };
      await host[action]();
      expect([host.name(), host.error(), host.stale()]).toEqual(["Archive", "Refused", false]);
    },
  );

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

  it("says at once why a category that holds others is kept, and asks nothing", async () => {
    const { host, sent, confirm } = await page();
    await host.remove();
    expect(host.error()).toBe("“Biology” has a subcategory. Delete the subcategory first.");
    expect([host.stale(), confirm.mock.calls.length, sent()]).toEqual([false, 0, []]);
  });

  it("says how much the server found in a category it would not delete, and shows it", async () => {
    const { host, state } = await page(undefined, "assay");
    host.notice.set("Category saved.");
    state.answer = (_path, method) => {
      if (method !== "DELETE") return undefined;
      defined(findCategory(state.root, "assay")).node.children.push(node("rna", "RNA", manager), node("dna", "DNA", manager));
      throw new HttpError(409, "Refused", "categoryCanNotBeDeleted", undefined, false, {}, undefined, {
        childCategoryCount: 2, artifactCount: 1,
      });
    };
    await host.remove();
    expect(host.error()).toBe(
      "“Assay” has 2 subcategories. Delete the subcategories first. “Assay” is attached to an artifact. " +
        "Remove it from that artifact first, through the REST API.",
    );
    expect([host.stale(), host.notice()]).toEqual([false, ""]);
    expect(defined(host.selected()).children).toHaveLength(2);
  });

  it("asks before anything typed is lost, and only then", async () => {
    const { host, confirm } = await page();
    expect(await host.mayLeave(false)).toBe(true);
    host.description.set("Half an hour of work");
    confirm.mockResolvedValueOnce(false);
    expect(await host.mayLeave(false)).toBe(false);
    host.description.set("");
    host.newName.set("Genomics");
    expect(await host.mayLeave(false)).toBe(true);
    expect(confirm.mock.calls.map(([message]) => message)).toEqual([
      "Discard unsaved changes?", "Discard unsaved changes?",
    ]);
  });

  it("asks before it is left with someone chosen and not given a role, and stays there when a category is added", async () => {
    const { host, confirm } = await page();
    let chosen: { name: string; role: string } | undefined;
    Object.assign(host, { access: () => ({ chosen: () => chosen }) });
    const warned = () => {
      const event = new Event("beforeunload", { cancelable: true });
      host.beforeUnload(event as BeforeUnloadEvent);
      return event.defaultPrevented;
    };
    expect([await host.mayLeave(false), warned()]).toEqual([true, false]);
    chosen = { name: "Team", role: "Editor" };
    expect(warned()).toBe(true);
    confirm.mockResolvedValueOnce(false);
    expect(await host.mayLeave(false)).toBe(false);
    expect(confirm.mock.calls).toEqual([["Leave without adding Team as Editor?"]]);
    host.newName.set("Genomics");
    await host.create();
    expect(host.selectedId()).toBe("biology");
  });

  it("says that a name is required only to someone who can change it", async () => {
    const { host } = await page();
    expect(host.nameMissing()).toBe(false);
    host.name.set("  ");
    expect(host.nameMissing()).toBe(true);
    await host.select("archive");
    host.name.set("");
    expect(host.nameMissing()).toBe(false);
  });

  it("asks about an unfinished root only when the page is left", async () => {
    const { host, confirm } = await page(server(node("root", "CEDAR", ["createChildCategory"], tree().children)), "");
    host.toggleNewRoot();
    host.newRootName.set("CDE");
    expect(await host.mayLeave(false)).toBe(true);
    expect(confirm).not.toHaveBeenCalled();
    await host.mayLeave(true);
    expect(confirm).toHaveBeenCalledTimes(1);
  });

  it("lets a change end before another category is selected", async () => {
    const { host, state } = await page();
    let answer = () => {};
    state.answer = (_path, method) =>
      method === "PATCH"
        ? new Promise((resolve) => {
            answer = () => {
              defined(findCategory(state.root, "biology")).node["schema:name"] = "Life";
              resolve({});
            };
          })
        : undefined;
    host.name.set("Life");
    const saving = host.save();
    let left = false;
    const leaving = host.mayLeave(false).then((may) => (left = may));
    await Promise.resolve();
    expect(left).toBe(false);
    answer();
    await Promise.all([saving, leaving]);
    expect([left, host.name(), host.dirty()]).toEqual([true, "Life", false]);
  });

  it("makes a change asked for while the category's revision is still being read", async () => {
    const { host, state, sent } = await page();
    let answer = () => {};
    state.answer = (path) =>
      path === "/categories/assay" ? new Promise((resolve) => (answer = () => resolve({ "@id": "assay", "schema:name": "Assay" }))) : undefined;
    const selecting = host.select("assay");
    host.newName.set("Blot");
    const adding = host.create();
    await Promise.resolve();
    expect([host.busy(), sent().length]).toEqual([true, 0]);
    state.etag = '"2"';
    answer();
    await selecting;
    state.answer = undefined;
    await adding;
    expect(sent()).toHaveLength(1);
    expect(sent()[0]).toEqual(["/categories", "POST", expect.objectContaining({ parentCategoryId: "assay", "schema:name": "Blot" })]);
    expect([host.busy(), host.newName(), host.error()]).toEqual([false, "", ""]);
  });

  it("makes no change when the read before it failed", async () => {
    const { host, state, sent } = await page();
    let fail = () => {};
    state.answer = (path) =>
      path === "/categories/assay" ? new Promise((_resolve, reject) => (fail = () => reject(new HttpError(500, "Down")))) : undefined;
    const selecting = host.select("assay");
    host.newName.set("Blot");
    const adding = host.create();
    fail();
    await Promise.all([selecting, adding]);
    expect([sent().length, host.busy(), host.stale(), host.newName(), host.error()]).toEqual([0, false, true, "Blot", "Down"]);
  });

  it("opens on the category its address names, and says when the tree does not hold it", async () => {
    const { host } = await page(undefined, "");
    const router = TestBed.inject(Router);
    host.selectedId.set("assay");
    await host.reload();
    expect([host.selected()?.["schema:name"], host.missing()]).toEqual(["Assay", false]);
    await host.select("gone");
    expect([host.selected(), host.missing(), host.error()]).toEqual([undefined, true, ""]);
    host.pick("biology");
    await vi.waitFor(() => expect(router.url).toBe("/?categoryId=biology"));
  });

  it("clears a search that would hide what a change left to show", async () => {
    const { host, state } = await page();
    const adding = (id: string, name: string) => {
      state.answer = (_path, method) => {
        if (method !== "POST") return undefined;
        defined(findCategory(state.root, "biology")).node.children.push(node(id, name, manager));
        return { "@id": id };
      };
      host.newName.set(name);
      return host.create();
    };
    // Biology matches, so what it holds can be reached.
    host.query.set("biol");
    await adding("genomics", "Genomics");
    expect([host.query(), host.added()]).toEqual(["biol", "genomics"]);
    host.query.set("assay");
    await adding("imaging", "Imaging");
    expect([host.query(), host.added()]).toEqual(["", "imaging"]);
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

  it("says whether the person can attach the selected category", async () => {
    const { host } = await page();
    expect(host.canAttach()).toBe(true);
    await host.select("archive");
    expect(host.canAttach()).toBe(false);
  });

  it("states the role that lets the person attach the category", async () => {
    const { host, state } = await page();
    expect(host.held()).toBe("You hold the Manager role here (directly or through a parent category).");
    const rights = defined(findCategory(state.root, "biology")).node.currentUserPermissions;
    const heldAs = async (role: string | null, owner = false) => {
      Object.assign(rights, { role, owner });
      await host.reload();
      return host.held();
    };
    expect(await heldAs("classifier")).toContain("the Classifier role");
    expect(await heldAs("viewer", true)).toBe("You own this category.");
    // An administrator can attach a category without a role that allows it.
    expect(await heldAs("viewer")).toBe("");
    expect(await heldAs(null)).toBe("");
  });

  it("gives the roles section the categories above the selected one, without the internal root", async () => {
    const { host } = await page();
    expect(host.above()).toEqual([]);
    await host.select("assay");
    expect(host.above().map((c) => c["@id"])).toEqual(["biology"]);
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
    admin.state.answer = (_path, method) => {
      if (method !== "POST") return undefined;
      admin.state.root.children.push({ ...node("cde", "CDE", manager), "schema:description": "Common Data Elements" });
      return { "@id": "cde" };
    };
    await admin.host.createRoot();
    expect(admin.sent()[0]?.slice(0, 3)).toEqual([
      "/categories", "POST",
      { "schema:name": "CDE", "schema:description": "Common Data Elements", parentCategoryId: "root" },
    ]);
    expect([admin.host.selectedId(), admin.host.newRootOpen(), admin.host.canAttach()]).toEqual(["cde", false, true]);
  });
});

describe("a category's people and groups", () => {
  async function access(from = server(), capabilities = manager, above: CategoryNode[] = []) {
    const confirm = provide(from);
    const fixture = TestBed.createComponent(CategoryAccess);
    fixture.componentRef.setInput("category", node("biology", "Biology", capabilities));
    fixture.componentRef.setInput("above", above);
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
    expect(await search(host, "b")).toEqual([{ id: "bob", name: "Bob", label: "Bob" }]);
  });

  it("lists people and groups by name", async () => {
    const from = server();
    from.state.permissions = {
      owner: { "@id": "ann" },
      userPermissions: [
        { user: { "@id": "u2", firstName: "Zoe" }, role: "editor" },
        { user: { "@id": "u1", firstName: "Bob" }, role: "manager" },
      ],
      groupPermissions: [{ group: { "@id": "team", "schema:name": "Team" }, role: "classifier" }],
    } as Permissions;
    const { host } = await access(from);
    expect(host.rows().map((row) => row.name)).toEqual(["Bob", "Team", "Zoe"]);
  });

  it("says why someone who has a role already is not offered", async () => {
    const from = server();
    from.state.permissions = {
      owner: { "@id": "ann", firstName: "Ann" },
      userPermissions: [
        { user: { "@id": "bob", firstName: "Bob" }, role: "editor" },
        { user: { "@id": "bobby", firstName: "Bobby" }, role: "editor" },
      ],
      groupPermissions: [],
    } as Permissions;
    const { host } = await access(from);
    expect(host.leftOut()("ann")).toBe("Ann already has a role here.");
    expect(host.leftOut()("BOB")).toBe("All matches already have a role here.");
    expect(host.leftOut()("Zoe")).toBe("");
  });

  it("says the roles are being read only when that takes a while", async () => {
    vi.useFakeTimers();
    try {
      const from = server();
      let answer = () => {};
      from.state.answer = (path) =>
        path.endsWith("/permissions") ? new Promise((resolve) => (answer = () => resolve(from.state.permissions))) : undefined;
      provide(from);
      const fixture = TestBed.createComponent(CategoryAccess);
      fixture.componentRef.setInput("category", node("biology", "Biology", manager));
      fixture.componentRef.setInput("groups", [team]);
      fixture.detectChanges();
      const host = fixture.componentInstance;
      expect(host.slow()).toBe(false);
      await vi.advanceTimersByTimeAsync(slowReadDelay);
      expect(host.slow()).toBe(true);
      answer();
      await vi.advanceTimersByTimeAsync(0);
      expect([host.slow(), host.busy()]).toEqual([false, false]);
    } finally {
      vi.useRealTimers();
    }
  });

  it("says who was chosen and not added, for the page to ask about", async () => {
    const { host, fixture } = await access();
    expect(host.chosen()).toBeUndefined();
    host.pick("team");
    host.role.set("editor");
    expect(host.chosen()).toEqual({ name: "Team", role: "Editor" });
    fixture.componentRef.setInput("category", node("biology", "Biology", ["readCategory"]));
    expect(host.chosen()).toBeUndefined();
  });
  it("says that a change is being saved once that takes a while", async () => {
    const from = server();
    const { host } = await access(from);
    vi.useFakeTimers();
    try {
      let answer = () => {};
      from.state.answer = (_path, method, body) =>
        method === "PUT"
          ? new Promise((resolve) => (answer = () => resolve({ ...from.state.permissions, ...(body as object) })))
          : undefined;
      host.pick("team");
      const adding = host.add();
      await vi.advanceTimersByTimeAsync(slowSave - 1);
      expect(host.slowToSave()).toBe(false);
      await vi.advanceTimersByTimeAsync(1);
      expect(host.slowToSave()).toBe(true);
      answer();
      await adding;
      expect([host.slowToSave(), host.error()]).toEqual([false, ""]);
    } finally {
      vi.useRealTimers();
    }
  });
  it("tells apart people with one name by their email address, in the table and in each question", async () => {
    const twin = (id: string) => ({ "@id": id, firstName: "Kim", lastName: "Lee", email: id + "@example.org" });
    const from = server();
    from.state.permissions = {
      owner: twin("k1"),
      userPermissions: [{ user: twin("k2"), role: "editor" }, { user: { "@id": "bob", firstName: "Bob", email: "b@example.org" }, role: "editor" }],
      groupPermissions: [],
    } as Permissions;
    const { host, fixture, confirm } = await access(from);
    expect([...rendered(fixture).querySelectorAll(".principal-name")].map((name) => name.textContent?.trim().replace(/\s+/g, " "))).toEqual([
      "Kim Lee k1@example.org", "Bob", "Kim Lee k2@example.org",
    ]);
    confirm.mockResolvedValue(false);
    const second = defined(host.rows()[1], "the second Kim Lee");
    expect(second.removeAria).toBe("Remove direct role for Kim Lee (k2@example.org)");
    await host.remove(second.grant);
    expect(confirm.mock.calls[0]?.[0]).toContain("Kim Lee (k2@example.org)");
    expect(host.leftOut()("Kim")).toBe("All matches already have a role here.");
  });
  it("asks before someone gives up their own Manager role, and only then", async () => {
    const from = accepting(server());
    from.state.permissions.userPermissions = [
      { user: { "@id": "bob" }, role: "manager" },
      { user: { "@id": "me" }, role: "manager" },
    ];
    const { host, sent, confirm } = await access(from);
    const grant = (id: string) => defined(host.grants().find((g) => g.node["@id"] === id));
    confirm.mockResolvedValueOnce(false);
    await host.changeRole(grant("me"), "classifier");
    expect(confirm.mock.calls[0]?.[0]).toBe("Change your own role on “Biology” to Classifier? You may not be able to change it back.");
    expect(sent()).toEqual([]);
    await host.changeRole(grant("bob"), "editor");
    await host.changeRole(grant("me"), "manager");
    expect(confirm).toHaveBeenCalledTimes(1);
    await host.changeRole(grant("me"), "editor");
    expect(confirm).toHaveBeenCalledTimes(2);
    expect(grant("me").role).toBe("editor");
  });

  it("asks for the person's own rights again along with the roles", async () => {
    const { host } = await access();
    const asked = vi.fn();
    host.reread.subscribe(asked);
    await host.reload();
    expect(asked).toHaveBeenCalledTimes(1);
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

  describe("with categories above it", () => {
    const above = [node("life", "Life", manager), node("science", "Science", manager)];
    type Roles = Partial<Record<"life" | "science", Partial<Permissions>>>;
    /** The roles on the categories above, each owned by the owner of this one unless it says otherwise. */
    function inheriting(roles: Roles) {
      const from = server();
      from.state.answer = (path) => {
        const id = (["life", "science"] as const).find((c) => path === `/categories/${c}/permissions`);
        return id && { ...from.state.permissions, userPermissions: [], groupPermissions: [], ...roles[id] };
      };
      return from;
    }
    const user = (id: string, role: string) => ({ user: { "@id": id, firstName: id }, role });
    const summary = (host: CategoryAccess) => host.inheritedRows().map((r) => [r.id, r.role, r.from]);

    it("shows the roles it inherits, which cannot be changed here", async () => {
      const from = inheriting({ science: { groupPermissions: [{ group: { "@id": "everyone" }, role: "classifier" }] } });
      const { fixture, host, sent } = await access(from, manager, above);
      expect(host.error()).toBe("");
      const rows = [...rendered(fixture).querySelectorAll(".access-row.inherited")];
      const cells = rows.map((row) =>
        [".principal-name", ".inherited-from", ".type-cell", ".role-cell"].map((c) => row.querySelector(c)?.textContent?.trim()),
      );
      expect(cells).toEqual([["Everyone", "From Science", "Group", "Classifier"]]);
      expect(rows[0]?.querySelectorAll("button, select, input")).toHaveLength(0);
      // Everyone can still be given a role here.
      expect(host.options().map((o) => o.id)).toContain("everyone");
      expect(sent()).toEqual([]);
    });

    it("marks a listed group that only shares the built-in group's name, and no group it cannot look up", async () => {
      const named = (id: string) => ({ group: { "@id": id, "schema:name": "Everyone" }, role: "classifier" });
      const from = inheriting({ science: { groupPermissions: [named("everyone"), named("old"), named("unlisted")] } });
      const { fixture, host } = await access(from, manager, above);
      fixture.componentRef.setInput("groups", [everyone, { "@id": "old", "schema:name": "Everyone" }]);
      expect(Object.fromEntries(host.inheritedRows().map((row) => [row.id, row.name]))).toEqual({
        everyone: "Everyone",
        old: "Everyone, not the built-in group",
        unlisted: "Everyone",
      });
    });

    it("takes the strongest role a person inherits, and the nearest category that gives it", async () => {
      const { host } = await access(
        inheriting({
          life: { userPermissions: [user("bob", "editor"), user("cat", "manager"), user("dan", "viewer")] },
          science: { userPermissions: [user("bob", "editor"), user("cat", "classifier")] },
        }),
        manager,
        above,
      );
      expect(summary(host)).toEqual([["bob", "editor", "Science"], ["cat", "manager", "Life"]]);
    });

    it("leaves out a role that adds nothing to the one held here", async () => {
      const from = inheriting({
        science: { userPermissions: [user("ann", "manager"), user("bob", "editor"), user("cat", "manager")] },
      });
      from.state.permissions.userPermissions = [user("bob", "editor"), user("cat", "classifier")];
      const { host } = await access(from, manager, above);
      expect(summary(host)).toEqual([["cat", "manager", "Science"]]);
    });

    it("shows the owner of a category above as a Manager", async () => {
      const { host } = await access(inheriting({ life: { owner: { "@id": "bob", firstName: "Bob" } } }), manager, above);
      expect(summary(host)).toEqual([["bob", "manager", "Life"]]);
    });

    it("offers a reload when the roles above cannot be read", async () => {
      const from = inheriting({});
      const answer = defined(from.state.answer);
      from.state.answer = (path, method) => {
        if (path === "/categories/life/permissions") throw new HttpError(503, "Down");
        return answer(path, method);
      };
      const { host, fixture } = await access(from, manager, above);
      expect([host.permissions(), host.error()]).toEqual([null, "Down"]);
      expect(rendered(fixture).textContent).toContain("Reload permissions");
      from.state.answer = answer;
      await host.load();
      expect([host.permissions()?.owner["@id"], host.error()]).toEqual(["ann", ""]);
    });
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
