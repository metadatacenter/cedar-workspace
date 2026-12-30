import { capabilities, expect, resource } from "./fixtures.mjs";

const collections = { folder: "folders", template: "templates", element: "template-elements", field: "template-fields", instance: "template-instances" };

/**
 * A server that keeps its items, for tests that follow what an action leaves behind. `items` lists each
 * item's id, type, name and folder. Home holds what names no folder. The state is open to the test: an
 * item can be renamed, closed to the person or refused while the page is open. An item can also name its
 * `version`, its `status` and the `actions` its permissions offer, and items of one `series` are
 * versions of the same artifact, listed newest first in each one's report.
 */
export async function statefulWorkspace(page, items) {
  const state = { items: new Map(), requests: [], refuse: null, hold: null };
  const put = ({ id, type = "template", name = id, folder = "home", ...rest }) =>
    state.items.set(id, { id, type, name, folder, revision: 1, description: "", capabilities: [...capabilities, "moveIntoFolder", "copyIntoFolder"], ...rest });
  put({ id: "home", type: "folder", name: "My workspace", folder: null });
  items.forEach(put);
  const path = (item) => {
    const above = [];
    for (let at = item; at; at = state.items.get(at.folder)) above.unshift(at);
    return above;
  };
  const describe = (item) => ({
    ...resource,
    "@id": item.id,
    resourceType: item.type,
    "schema:name": item.name,
    "schema:description": item.description,
    ...(item.modified ? { "pav:lastUpdatedOn": item.modified } : {}),
    ...(item.instances ? { numberOfInstances: item.instances } : {}),
    ...(item.version ? { "pav:version": item.version } : {}),
    ...(item.status ? { "bibo:status": "bibo:" + item.status } : {}),
    currentUserPermissions: {
      owner: item.owner ?? true,
      capabilities: item.capabilities,
      ...(item.actions ? { availableActions: item.actions } : {}),
    },
  });
  const report = (item) => ({
    ...describe(item),
    pathInfo: path(item).map(describe),
    ...(item.series ? { versions: [...state.items.values()].filter((other) => other.series === item.series).map(describe) } : {}),
  });
  const refusal = (status, errorKey, message, parameters = {}) => ({ status, json: { errorKey, message, parameters } });
  const taken = (item, folder, name) =>
    [...state.items.values()].some((other) => other !== item && other.folder === folder && other.name === name);
  const listing = (found, query) => {
    const [offset, limit] = [Number(query.get("offset")), Number(query.get("limit"))];
    const order = (query.get("sort") ?? "").split(",").find((key) => key && key !== "foldersFirst");
    const types = query.get("resource_types")?.split(",");
    if (types) found = found.filter((item) => types.includes(item.type));
    const field = order?.replace("-", "") === "lastUpdatedOnTS" ? "modified" : "name";
    if (order) found = [...found].sort((a, b) => (order.startsWith("-") ? -1 : 1) * String(a[field]).localeCompare(String(b[field])));
    return { resources: found.slice(offset, offset + limit).map(describe), totalCount: found.length };
  };
  await page.route("**/api/resource/**", async (route) => {
    const request = route.request(), url = new URL(request.url()), method = request.method();
    const [collection, id, part] = decodeURIComponent(url.pathname).replace(/^.*\/api\/resource\//, "").split("/");
    const body = request.postDataJSON();
    state.requests.push({ method, path: url.pathname, query: url.searchParams, body, revision: request.headers()["if-match"], type: request.headers()["content-type"] });
    const answer = (json, status = 200) =>
      route.fulfill({ status, json, headers: { ETag: `"${state.items.get(id)?.revision ?? 1}"` } });
    if (state.hold) await state.hold({ method, collection, id, part });
    const refused = state.refuse?.({ method, collection, id, part, body });
    if (refused) return route.fulfill(refused);
    if (collection === "search") {
      if (url.searchParams.has("is_based_on")) return answer({ resources: [], totalCount: 0 });
      const text = (url.searchParams.get("q") ?? "").toLowerCase();
      return answer(listing([...state.items.values()].filter((item) => item.folder && item.name.toLowerCase().includes(text)), url.searchParams));
    }
    if (collection === "command") {
      const item = state.items.get(body["@id"]);
      const folder = body.targetFolderId ?? body.folderId;
      if (id === "move-resource-to-folder") {
        if (taken(item, folder, item.name)) return route.fulfill(refusal(409, "uniqueConstraintCollision", "A sibling with the same name already exists"));
        Object.assign(item, { folder, revision: item.revision + 1 });
        return answer(describe(item), 201);
      }
      const made = `made-${state.items.size}`;
      put({ ...item, id: made, folder, name: body.nameTemplate ?? item.name, revision: 1 });
      return answer(describe(state.items.get(made)), 201);
    }
    // A deployment whose identifiers the page can mint names the folder it creates, and another does not.
    if (collection === "folders" && (method === "PUT" || method === "POST") && !part) {
      const name = body["schema:name"], made = body["@id"] ?? `made-${state.items.size}`;
      if (taken(null, body.folderId, name)) return route.fulfill(refusal(409, "nodeAlreadyPresent", "There is already a resource with the same name in the requested folder!", { name }));
      put({ id: made, type: "folder", name, folder: body.folderId, description: body["schema:description"] });
      return answer(describe(state.items.get(made)), 201);
    }
    const item = state.items.get(id);
    if (!item || collections[item.type] !== collection) return route.fallback();
    if (part === "contents") return answer({ ...listing([...state.items.values()].filter((r) => r.folder === id), url.searchParams), pathInfo: path(item).map(describe) });
    if (part === "publication") return answer(describe(item));
    if (part === "version") {
      if (request.headers()["if-match"] !== `"${item.revision}"`)
        return route.fulfill(refusal(412, "artifactHasMovedOn", "The artifact has changed since it was read"));
      Object.assign(item, { version: body.newVersion, revision: item.revision + 1 });
      return answer(describe(item));
    }
    if (method === "PATCH") {
      const name = body["schema:name"] ?? item.name;
      if (item.type === "folder" && taken(item, item.folder, name)) return route.fulfill(refusal(409, "nodeAlreadyPresent", "There is already a resource with the same name in the requested folder!", { name }));
      Object.assign(item, { name, description: body["schema:description"] ?? item.description, revision: item.revision + 1 });
      return answer(describe(item));
    }
    if (method === "DELETE") {
      state.items.delete(id);
      return route.fulfill({ status: 204 });
    }
    return answer(part === "report" ? report(item) : item.type === "folder" ? report(item) : describe(item));
  });
  return Object.assign(state, {
    put,
    writes: () => state.requests.filter((request) => request.method !== "GET"),
    /** The listings read so far, as the page asked for them. */
    listings: () => state.requests.filter((request) => /\/(contents|search)$/.test(request.path) && !request.query.has("is_based_on")),
  });
}

export const row = (page, name) => page.locator(".explorer-item").filter({ has: page.locator(".explorer-name, a").getByText(name, { exact: true }) });
export const info = (page) => page.locator("#workspace-information");
export const notice = (page) => page.locator(".toast");
export const question = (page) => page.locator(".confirmation-dialog");

/** Open a listing and wait for its items. */
export async function open(page, query = "folderId=home&view=list") {
  await page.goto(`/dashboard?${query}`);
  await settled(page);
}
export async function settled(page) {
  await expect(page.locator(".table-scroll")).toHaveAttribute("aria-busy", "false");
}
/** Choose an item's command from its row menu. */
export async function choose(page, name, command) {
  await page.getByRole("button", { name: `Actions for ${name}`, exact: true }).click();
  await page.locator(".resource-menu").getByRole("button", { name: command, exact: true }).click();
}
