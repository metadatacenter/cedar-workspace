import { test as base, expect } from "@playwright/test";
const owner = { "@id": "owner", firstName: "Alex", lastName: "Researcher" };
const collaborator = {
  "@id": "collaborator",
  firstName: "Sam",
  lastName: "Curator",
};
const group = {
  "@id": "team",
  "schema:name": "Research team",
  "schema:description": "Shared study metadata",
};
export const capabilities = [
  "readResource",
  "updateResource",
  "createInFolder",
  "manageGrants",
  "transferOwnership",
  "deleteResource",
  "moveResource",
  "copyFromResource",
  "populate",
  "publish",
  "createDraft",
  "enableOpenView",
];
export const resource = {
  "@id": "template",
  resourceType: "template",
  "schema:name": "Study metadata",
  "schema:description": "A representative template for shared research.",
  "pav:version": "1.0.0",
  "bibo:status": "bibo:draft",
  "pav:createdOn": "2026-01-01T12:00:00Z",
  "pav:lastUpdatedOn": "2026-01-02T12:00:00Z",
  ownedByUserName: "Alex Researcher",
  currentUserPermissions: { capabilities, owner: true },
};
/** The signed-in user's home folder, where the dashboard opens. */
const home = {
  ...resource,
  "@id": "home",
  resourceType: "folder",
  "schema:name": "My workspace",
};
/**
 * Gives WebKit on Linux the pointer focus of Safari on macOS, where people use it.
 *
 * Safari focuses no button, checkbox or radio button that a pointer presses. The control that had
 * focus loses it to the nearest focusable element around the pressed one, such as
 * `<main tabindex="-1">`, or to the page when there is none. WebKit on Linux focuses the pressed
 * control, as Chromium and Firefox do, so a component that closes when focus leaves it passes
 * there and fails in Safari. CI and the reactor run this suite in a Linux container, and only
 * this script lets them see the difference.
 *
 * The script cancels the engine's handling of the press, which is what focuses the control, and
 * moves focus itself once the page's own listeners have run. The page still sees a press nobody
 * cancelled, as it would in Safari, so code that tells a cancelled press from a pointer press keeps
 * working. When the page cancels the press itself, focus stays where it was, as in every browser.
 *
 * Links and anything draggable are left alone, because cancelling a press on one also cancels
 * dragging it. A label whose text is pressed moves focus as Safari does, and the engine then
 * focuses its control, which Safari would not. Both cases still fail a component that closes on
 * that first move.
 */
function safariPointerFocus() {
  const control =
    'button, input[type="checkbox"], input[type="radio"], input[type="button"], input[type="submit"], input[type="reset"]';
  const focusable = "[tabindex], a[href], [contenteditable=''], [contenteditable='true'], dialog";
  const parent = (node) =>
    node.parentElement ?? (node.getRootNode() instanceof ShadowRoot ? node.getRootNode().host : null);
  // Presses this script cancelled, and those among them the page cancelled as well.
  const ours = new WeakSet();
  const theirs = new WeakSet();
  const prevent = Event.prototype.preventDefault;
  const prevented = Object.getOwnPropertyDescriptor(Event.prototype, "defaultPrevented").get;
  Event.prototype.preventDefault = function () {
    if (ours.has(this)) theirs.add(this);
    return prevent.call(this);
  };
  Object.defineProperty(Event.prototype, "defaultPrevented", {
    configurable: true,
    enumerable: true,
    get() {
      return ours.has(this) ? theirs.has(this) : prevented.call(this);
    },
  });
  let pending;
  const settle = () => {
    const press = pending;
    pending = undefined;
    if (!press || theirs.has(press.event)) return;
    let around = parent(press.control);
    while (around && !around.matches(focusable)) around = parent(around);
    if (around) around.focus({ preventScroll: true });
    else {
      // Inside a shadow root, such as an embedded editor's, `document.activeElement` is its host.
      let active = document.activeElement;
      while (active?.shadowRoot?.activeElement) active = active.shadowRoot.activeElement;
      if (active instanceof HTMLElement || active instanceof SVGElement) active.blur();
    }
  };
  window.addEventListener(
    "mousedown",
    (event) => {
      settle();
      const path = event.composedPath();
      const pressed = path.find((node) => node instanceof Element && node.matches(control));
      if (event.button !== 0 || !pressed || pressed.matches(":disabled")) return;
      if (path.some((node) => node instanceof Element && node.getAttribute("draggable") === "true"))
        return;
      ours.add(event);
      prevent.call(event);
      pending = { event, control: pressed };
    },
    { capture: true },
  );
  // The page's listeners have run once the press reaches the window again. A press whose
  // propagation the page stopped moves focus before the button's release instead.
  window.addEventListener("mousedown", (event) => {
    if (pending?.event === event) settle();
  });
  window.addEventListener("mouseup", settle, { capture: true });
}

export const test = base.extend({
  // Safari on macOS, under the system's default keyboard settings, moves Tab between text fields
  // only, and Option-Tab through every control, as Tab does in the other engines and in WebKit
  // elsewhere. There a Tab a test presses is sent as Option-Tab.
  page: async ({ page, browserName }, use) => {
    if (process.platform === "darwin" && browserName === "webkit") {
      const press = page.keyboard.press.bind(page.keyboard);
      page.keyboard.press = (key, options) =>
        press(/^(Shift\+)?Tab$/.test(key) ? `Alt+${key}` : key, options);
    }
    if (process.platform !== "darwin" && browserName === "webkit")
      await page.addInitScript(safariPointerFocus);
    await use(page);
  },
  api: async ({ page, baseURL }, use) => {
    await page.clock.setFixedTime(new Date("2026-01-03T12:00:00Z"));
    const state = {
      permissions: { owner, userPermissions: [{ user: collaborator, role: "viewer" }], groupPermissions: [] },
      readonly: false,
      monitoring: false,
      // Every folder listing and search comes back empty.
      emptyFolder: false,
      members: [
        { user: owner, administrator: true, member: true },
        { user: collaborator, administrator: false, member: true },
      ],
      fail: false,
      requests: [],
      profileWrites: [],
      pending: false,
      // The listing preferences the profile keeps, as the user server serves them to a new account.
      listing: {
        resourceTypes: [],
        modified: null,
        modifiedAfter: null,
        modifiedBefore: null,
        version: "all",
        sortBy: "name",
        sortDirection: "asc",
        filters: {},
        foldersFirst: false,
        viewMode: "grid",
      },
    };
    await page.addInitScript(() => {
      window.KeycloakUserHandler = class {
        initUserHandler(ok) {
          ok(true);
        }
        refreshToken(seconds, ok) {
          ok();
        }
        getToken() {
          return "fixture-token";
        }
        getParsedToken() {
          return { sub: "owner", email: "alex@example.org" };
        }
        doLogin() {
          throw Error("Unexpected authentication redirect");
        }
      };
    });
    // Host contract fixture only: CEE's own pixels are protected in its existing suite.
    await page.route("**/third_party_components/**", (route) =>
      route.fulfill({
        contentType: "text/javascript",
        body: `
      window.cedarEmbeddableEditorVersion = 'fixture';
      customElements.define('cedar-embeddable-editor', class extends HTMLElement {
        captureSave() { return {metadata: structuredClone(this.currentMetadata), needsElementIds: false}; }
        template={};
        currentMetadata = {}; dataQualityReport = {isValid:true};
        connectedCallback() { queueMicrotask(() => this.eventHandler?.ready?.()); }
        accepted = false;
        set templateAndInstanceObject(value) { if (this.accepted) throw Error('CEE inputs are set once'); this.accepted = true; this.template=structuredClone(value.templateObject); this.currentMetadata = structuredClone(value.instanceObject); }
        set templateObject(value) { if (this.accepted) throw Error('CEE inputs are set once'); this.accepted = true; this.template=structuredClone(value); this.currentMetadata = { 'schema:isBasedOn': value['@id'] }; }
        reveal(location) { (window.__ceeReveals ??= []).push(location); return Promise.resolve(true); }
      });
    `,
      }),
    );
    await page.route("**/config/embeddable-editor-config.json", (route) =>
      route.fulfill({ json: {} }),
    );
    await page.route("**/scripts/**", (route) =>
      route.fulfill({ contentType: "text/javascript", body: "" }),
    );
    await page.route("**/config/version.js", (route) =>
      route.fulfill({ contentType: "text/javascript", body: "" }),
    );
    await page.route("**/config/url-service.conf.json", (route) =>
      route.fulfill({
        json: {
          resourceRestAPI: baseURL + "/api/resource",
          userRestAPI: baseURL + "/api/user",
          groupRestAPI: baseURL + "/api/group",
          workspaceFrontend: baseURL,
          templateDesignerFrontend: baseURL,
          openViewBase: baseURL,
          monitoringFrontend: baseURL,
        },
      }),
    );
    await page.route("**/api/**", async (route) => {
      const request = route.request(),
        url = new URL(request.url()),
        path = decodeURIComponent(url.pathname);
      const record = {
        method: request.method(),
        path,
        body: request.postDataJSON(),
        revision: request.headers()["if-match"],
      };
      // Choosing a listing preference writes the profile in the background. It is recorded apart
      // from the other requests, so a spec asserting what a dialog wrote need not discount it.
      if (record.method === "PATCH" && path === "/api/user/users/owner") state.profileWrites.push(record);
      else state.requests.push(record);
      if (state.pending && request.method() !== "GET")
        await new Promise((resolve) => setTimeout(resolve, 250));
      if (state.fail && request.method() !== "GET")
        return route.fulfill({
          status: 412,
          json: { message: "This resource changed. Reload before saving." },
        });
      const item = {
        ...resource,
        currentUserPermissions: {
          capabilities: state.readonly ? ["readResource"] : capabilities,
          owner: !state.readonly,
        },
        categories: (state.categories ?? []).map((id) => buildCategoryPaths(state.categoryTree ?? categoryTree)[id]),
      };
      let body;
      const refusal = categoryReply(state, request, path);
      if (refusal) return route.fulfill({ headers: { ETag: '"fixture-revision"' }, ...refusal });
      if (path.endsWith("/summary")) body = { createdAt: "2026-01-01T12:00:00Z" };
      else if (path.endsWith("/apiKeys")) body = { apiKeys: [] };
      else if (path === "/api/user/users/owner") {
        const submitted = request.method() === "PATCH" ? request.postDataJSON() : {};
        if ("uiPreferences.workspace" in submitted) state.listing = submitted["uiPreferences.workspace"];
        body = {
          ...owner,
          homeFolderId: "home",
          permissions: state.monitoring ? ["permission_monitor_read"] : [],
          email: "alex@example.org",
          uiPreferences: { preferredDateFormat: "yyyy-MM-dd", workspace: state.listing },
        };
      }
      else if (path.endsWith("/permissions")) {
        if (request.method() === "PUT") {
          const submitted = request.postDataJSON();
          // The server keeps the principals it was sent. One it does not know is refused, never
          // answered as another, so a write naming the wrong principal cannot look like the right one.
          const users = { [owner["@id"]]: owner, [collaborator["@id"]]: collaborator };
          if (
            !submitted.userPermissions.every((g) => g.user?.["@id"] in users) ||
            !submitted.groupPermissions.every((g) => g.group?.["@id"] === group["@id"])
          )
            return route.fulfill({ status: 400, json: { message: "Unknown principal" } });
          state.permissions = { ...submitted,
            userPermissions: submitted.userPermissions.map(g => ({ ...g, user: users[g.user["@id"]] })),
            groupPermissions: submitted.groupPermissions.map(g => ({ ...g, group })),
          };
        }
        body = state.permissions;
      }
      else if (path.endsWith("/members"))
        body = {
          members: [
            { user: owner, administrator: true, member: true },
            { user: collaborator, administrator: false, member: true },
          ],
        };
      else if (path.endsWith("/groups/membership/me")) {
        const self = state.members.find(member => member.user["@id"] === owner["@id"]);
        body = {groups: self ? [{"@id": group["@id"], member: self.member, administrator: self.administrator}] : []};
      }
      else if (path.endsWith("/groups/team/administrators"))
        body = {
          administrators: state.members.filter((member) => member.administrator)
            .map(({ user: { firstName, lastName } }) => ({ firstName, lastName })),
        };
      else if (path.endsWith("/groups/team/membership/me")) {
        if (request.method() === "DELETE")
          state.members = state.members.filter(member => member.user["@id"] !== owner["@id"]);
        const self = state.members.find(member => member.user["@id"] === owner["@id"]);
        body = {member: self?.member ?? false, administrator: self?.administrator ?? false};
      }
      else if (path.endsWith("/groups/team/users")) {
        if (request.method() === "PUT")
          state.members = request.postDataJSON().users.map((member) => ({
            ...member,
            user: member.user["@id"] === owner["@id"] ? owner : collaborator,
          }));
        body = { users: state.members };
      } else if (path.endsWith("/groups/team")) {
        body = request.method() === "PUT" ? { ...group, ...request.postDataJSON() } : group;
      }
      else if (path.endsWith("/groups"))
        body = request.method() === "POST" ? group : { groups: [group] };
      else if (path.endsWith("/users")) {
        // As the server does, find the users by name, its words in any order, and page them.
        const text = (url.searchParams.get("q") ?? "").toLowerCase();
        const words = text.split(/[\s,]+/).filter(Boolean);
        const matches = (name) =>
          name.includes(text) || (words.length > 1 && words.every((word) => (" " + name).includes(" " + word)));
        const limit = Number(url.searchParams.get("limit") ?? 100);
        const offset = Number(url.searchParams.get("offset") ?? 0);
        const found = (state.users ?? [owner, collaborator]).filter((user) =>
          matches(`${user.firstName} ${user.lastName}`.toLowerCase()));
        const next = new URL(url);
        next.searchParams.set("offset", offset + limit);
        body = {
          users: found.slice(offset, offset + limit),
          totalCount: found.length,
          paging: offset + limit < found.length ? { next: next.href } : {},
        };
      }
      else if (path.endsWith("/search/term-sources")) {
        const text = (url.searchParams.get("q") ?? "").toLowerCase();
        const termSources = ["LOINC", "NCIT", "SNOMEDCT", "HP"].filter((name) => name.toLowerCase().includes(text));
        body = { termSources, totalCount: termSources.length };
      }
      else if (path.endsWith("/contents") || path.endsWith("/search"))
        body = {
          resources: url.searchParams.has("is_based_on") || state.emptyFolder
            ? []
            : [{ ...item, pathInfo: state.pathInfo }],
          totalCount: state.emptyFolder ? 0 : 1,
          pathInfo: state.pathInfo ?? [home],
        };
      else if (path.includes("/folders/home")) body = home;
      else if (path.includes("/template-instances/instance"))
        body = path.endsWith("/report")
          ? item
          : {
              "@id": "instance",
              "schema:name": "Study record",
              "schema:isBasedOn": "template",
            };
      else if (path.includes("/templates/template")) body = item;
      else if (path.includes("/command/")) body = item;
      else
        throw new Error(
          "Unmocked fixture request: " + request.method() + " " + path,
        );
      await route.fulfill({
        json: body,
        headers: { ETag: '"fixture-revision"' },
      });
    });
    await use(state);
  },
});
export { expect };

const usable = ["readCategory", "attachCategory", "detachCategory"];
const editable = [...usable, "updateCategory", "createChildCategory", "deleteCategory"];
const managed = [...editable, "manageGrants", "transferOwnership"];
const category = (id, name, capabilities, children = []) => ({
  "@id": id,
  resourceType: "category",
  "schema:name": name,
  currentUserPermissions: { owner: false, role: capabilities === managed ? "manager" : "viewer", capabilities },
  children,
});
/** The categories the fixture serves. The person manages Biology and Assays, and only reads Archive. */
export const categoryTree = category("categories", "CEDAR", ["readCategory"], [
  category("biology", "Biology", managed, [category("assays", "Assays", managed)]),
  category("archive", "Archive", ["readCategory"]),
]);
const everyone = { "@id": "everyone", "schema:name": "Everyone", specialGroup: "everybody" };
/**
 * What the server answers about categories, or nothing for another request. `state.categoryTree` holds
 * the tree and `state.categoryRoles` each category's owner and roles, both as the person changed them.
 */
function categoryReply(state, request, path) {
  if (path === "/api/group/groups" && request.method() === "GET" && state.everyone)
    return { json: { groups: [group, everyone] } };
  const at = path.indexOf("/api/resource/categories");
  if (at !== 0) return undefined;
  const tree = (state.categoryTree ??= structuredClone(categoryTree));
  const [id, part] = path.slice("/api/resource/categories/".length).split("/");
  if (id === "tree") return { json: tree };
  const find = (node, wanted, parent) =>
    node["@id"] === wanted
      ? { node, parent }
      : node.children.map((child) => find(child, wanted, node)).find(Boolean);
  const method = request.method();
  const sent = request.postDataJSON();
  if (method === "POST") {
    const { node: parent } = find(tree, sent.parentCategoryId);
    if (parent.children.some((child) => child["schema:name"] === sent["schema:name"]))
      return {
        status: 409,
        json: {
          errorKey: "uniqueConstraintCollision",
          message: "A sibling with the same name already exists",
          parameters: { name: sent["schema:name"] },
        },
      };
    const made = category(sent["schema:name"].toLowerCase(), sent["schema:name"], managed);
    made["schema:description"] = sent["schema:description"] ?? "";
    parent.children.push(made);
    return { status: 201, json: made };
  }
  const { node, parent } = find(tree, id);
  if (part === "permissions") {
    const roles = (state.categoryRoles ??= {});
    const now = (roles[id] ??= {
      owner,
      userPermissions: [{ user: collaborator, role: "classifier" }],
      groupPermissions: [{ group, role: "editor" }],
    });
    if (method === "PUT") {
      const known = Object.fromEntries([owner, collaborator, group, everyone].map((p) => [p["@id"], p]));
      now.userPermissions = sent.userPermissions.map((g) => ({ ...g, user: known[g.user["@id"]] }));
      now.groupPermissions = sent.groupPermissions.map((g) => ({ ...g, group: known[g.group["@id"]] }));
    }
    if (method === "PATCH") now.owner = collaborator;
    return { json: now };
  }
  if (method === "PATCH") Object.assign(node, sent);
  if (method === "DELETE") {
    if (node.children.length)
      return {
        status: 409,
        json: {
          errorKey: "categoryCanNotBeDeleted",
          message: "Categories with children or attached artifacts can not be deleted",
        },
      };
    parent.children.splice(parent.children.indexOf(node), 1);
    return { status: 204 };
  }
  return { json: node };
}
function buildCategoryPaths(tree) {
  const out = {};
  (function paths(node, above) {
    const own = [...above, { "@id": node["@id"], "schema:name": node["schema:name"] }];
    out[node["@id"]] = own;
    for (const child of node.children) paths(child, own);
  })(tree, []);
  return out;
}
export async function dashboard(page) {
  await page.goto("/dashboard");
  // These shared scenarios exercise the list; explorer scenarios cover the default grid.
  await page.getByRole("button", { name: "List view", exact: true }).click();
  await expect(
    page.getByRole("link", { name: "Study metadata", exact: true }),
  ).toBeVisible();
  await expect(page.locator(".table-scroll")).toHaveAttribute(
    "aria-busy",
    "false",
  );
}
/**
 * Waits until any help the last pointer or focus movement scheduled has had its chance to open, so
 * that an absence checked next cannot come too early. Workspace opens help 250 ms after the pointer
 * arrives. A page timer runs only after every timer of equal or shorter delay started before it,
 * however loaded the page is, whereas a wait in the test process measures the test's own clock.
 */
export async function afterHelpDelay(page) {
  await page.evaluate(() => new Promise((resolve) => setTimeout(resolve, 300)));
}
export async function action(page, name) {
  await page
    .getByRole("button", { name: "Actions for Study metadata" })
    .click();
  await page
    .locator(".resource-menu")
    .getByRole("button", { name, exact: true })
    .click();
  const dialog = page.locator("dialog[open]");
  await expect(dialog).toBeVisible();
  // Rename and Move stay off until something changes, so the other buttons say that the dialog is ready.
  await expect(dialog.locator('form[aria-busy="true"]')).toHaveCount(0);
  await expect(dialog.locator('button:not([type="submit"])').last()).toBeEnabled();
}

/** A Yes/No field of a template. */
const yesNo = (name) => ({
  "@type": "https://schema.metadatacenter.org/core/TemplateField",
  "schema:name": name,
  _ui: { inputType: "boolean" },
  properties: { "@value": { type: ["boolean", "null"] } },
});
/**
 * What the More filters popovers choose from: folders inside Home, and a template by name that has Yes/No
 * fields. Each listing request is kept in the array returned, as its address, and answered by one template.
 */
export async function filterChoices(page, api) {
  // The address takes a category only under an identity the server would accept.
  const identified = (node) => ({
    ...node, "@id": "https://repo.example.org/categories/" + node["@id"], children: node.children.map(identified),
  });
  api.categoryTree = identified(categoryTree);
  const folder = (id, name) => ({ "@id": id, resourceType: "folder", "schema:name": name });
  const folders = { home: folder("home", "My workspace"), studies: folder("studies", "Studies"), archive: folder("archive", "Archive") };
  const samples = { Frozen: yesNo("Frozen"), Consent: yesNo("Consent"), Shipped: yesNo("Shipped") };
  const study = {
    "@id": "study",
    resourceType: "template",
    "schema:name": "Clinical Study",
    "pav:version": "1.0.0",
    _ui: { order: ["Samples"] },
    properties: {
      Samples: {
        "@type": "https://schema.metadatacenter.org/core/TemplateElement",
        "schema:name": "Samples",
        _ui: { order: Object.keys(samples) },
        properties: samples,
      },
    },
  };
  const listings = [];
  await page.route("**/api/resource/**", (route) => {
    const url = new URL(route.request().url());
    const query = url.searchParams;
    const path = decodeURIComponent(url.pathname.slice("/api/resource".length));
    const answer = (resources) => route.fulfill({ json: { resources, totalCount: resources.length, pathInfo: [folders.home] } });
    if (route.request().method() !== "GET") return route.fallback();
    if (query.has("offset") && query.get("limit") === "50") {
      listings.push(url);
      return answer([resource]);
    }
    if (query.get("resource_types") === "folder") return answer(path.startsWith("/folders/home/") ? [folders.archive, folders.studies] : path === "/search" ? [folders.studies] : []);
    if (path === "/search" && query.get("resource_types") === "template") return answer([study]);
    if (path === "/templates/study") return route.fulfill({ json: study });
    const named = path !== "/folders/home" && folders[path.slice("/folders/".length)];
    return named ? route.fulfill({ json: { ...named, pathInfo: [folders.home, named] } }) : route.fallback();
  });
  return listings;
}

/** The filters More filters offers, in its order, each with what its popover shows once it is ready. */
const filterPopovers = {
  Owner: "Add a person by name",
  Created: "Last 30 days",
  Category: "Biology",
  Status: "Published",
  Folder: "Studies",
  "Created by": "Add a person by name",
  "Version range": "From",
  OpenView: "Not enabled",
  "Search in": "Identifier",
  Answer: "Any of them",
  "Number of answers": "At most",
  Vocabulary: "LOINC",
  Datatype: "Controlled term",
  Source: "FHIR",
  "Rule kind": "Listed terms",
  Template: "Clinical Study",
  "Field value": "Field name",
  "Yes/No answer": "Samples › Frozen",
};
/** Open the More filters menu over the listing at an address. */
async function moreFilters(page, api, address, all) {
  await filterChoices(page, api);
  await page.goto("/dashboard?view=list" + address);
  await expect(page.locator(".table-scroll")).toHaveAttribute("aria-busy", "false");
  await page.getByRole("button", { name: "More filters", exact: true }).click();
  const menu = page.getByRole("dialog", { name: "More filters", exact: true });
  await expect(menu.getByRole("textbox", { name: "Find a filter" })).toBeFocused();
  if (all) await menu.getByRole("button", { name: "Show all 18 filters" }).click();
  return menu;
}
/** Each screen More filters adds to the listing, by name, for the gates that read every screen. */
export const filterScreens = {
  "more filters menu": async (page, api) => void (await moreFilters(page, api, "")),
  "full more filters menu": async (page, api) => void (await moreFilters(page, api, "", true)),
  "unavailable filters": async (page, api) => {
    const menu = await moreFilters(page, api, "&is_based_on=study", true);
    await expect(menu.getByText("Not with Template")).toHaveCount(7);
  },
  "no matching filter": async (page, api) => {
    const menu = await moreFilters(page, api, "");
    await menu.getByRole("textbox").fill("zz");
    await expect(menu.locator("[data-filter]")).toHaveCount(0);
  },
  "set filters": async (page, api) => {
    await filterChoices(page, api);
    await page.goto("/dashboard?view=list&publication_status=draft&owned_by=me&answer=Female|Male&term_source=LOINC&answer_count=-4");
    await expect(page.locator(".table-scroll")).toHaveAttribute("aria-busy", "false");
    await expect(page.locator("cedar-filter-chip.added")).toHaveCount(7);
  },
  ...Object.fromEntries(Object.entries(filterPopovers).map(([filter, shown]) => [
    `${filter} filter`,
    async (page, api) => {
      // Answer offers its choices of how answers join once there are two.
      const set = { "Yes/No answer": "&is_based_on=study", Answer: "&answer=Female|Male" }[filter] ?? "";
      const menu = await moreFilters(page, api, set);
      await menu.getByRole("textbox").fill(filter);
      await menu.getByRole("button", { name: filter, exact: true }).click();
      const popover = page.getByRole("dialog", { name: `Filter by ${filter}`, exact: true });
      await expect(
        popover.getByText(shown, { exact: true }).or(popover.getByLabel(shown, { exact: true })).first(),
      ).toBeVisible();
    },
  ])),
};
