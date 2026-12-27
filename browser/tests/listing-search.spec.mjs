import { test, expect } from "./fixtures.mjs";
import { statefulWorkspace, open, row, info, settled, choose } from "./stateful-workspace.mjs";

const search = (page) => page.getByRole("textbox", { name: "Search workspace" });
const sortMenu = (page) => page.getByRole("menu", { name: "Sort options" });
const sortChoice = (page, name) => sortMenu(page).getByRole("menuitemradio", { name, exact: true });
const openSort = (page) => page.getByRole("button", { name: "Sort options", exact: true }).click();
const lastSort = (server) => server.listings().at(-1).query.get("sort");
async function find(page, text) {
  await search(page).fill(text);
  await search(page).press("Enter");
  await expect(page).toHaveURL(new RegExp(`search=${text}`));
  await settled(page);
}
const items = [
  { id: "a", name: "Study A", modified: "2026-01-01T00:00:00Z" },
  { id: "b", name: "Study B", modified: "2026-02-01T00:00:00Z" },
  { id: "reports", type: "folder", name: "Reports" },
  { id: "c", name: "Study C", folder: "reports" },
];

test("a search lists its best matches first, whatever order the folders have", async ({ page, api }) => {
  const server = await statefulWorkspace(page, items);
  await open(page, "folderId=home&view=list&sort=-name");
  expect(lastSort(server)).toBe("-name");
  await openSort(page);
  await expect(sortMenu(page)).toBeVisible();
  await expect(sortChoice(page, "Best match")).toHaveCount(0);
  await page.keyboard.press("Escape");
  await find(page, "study");
  // The server ranks a search whose request names no order.
  expect(lastSort(server)).toBeNull();
  for (const heading of ["Name", "Last modified"])
    await expect(page.getByRole("columnheader", { name: heading })).toHaveAttribute("aria-sort", "none");
  await openSort(page);
  await expect(sortChoice(page, "Best match")).toHaveAttribute("aria-checked", "true");
  // Best match has one direction, so none is offered.
  await expect(sortMenu(page).getByRole("menuitemradio", { name: "Z to A", exact: true })).toHaveCount(0);
  await sortChoice(page, "Name").click();
  await expect.poll(() => lastSort(server)).toBe("name");
  await page.reload();
  await settled(page);
  expect(lastSort(server)).toBe("name");
  await openSort(page);
  await sortChoice(page, "Best match").click();
  await expect.poll(() => lastSort(server)).toBeNull();
  // Folders keep the order chosen for them, and the profile keeps no search order.
  await page.locator("nav.destinations").getByRole("link", { name: "Home", exact: true }).click();
  await expect.poll(() => lastSort(server)).toBe("-name");
  expect(api.profileWrites.filter((write) => write.body["uiPreferences.workspace"]?.sortBy !== "name")).toEqual([]);
});

test("Last modified lists the newest first, and the oldest on a second press", async ({ page, api }) => {
  const server = await statefulWorkspace(page, items);
  await open(page);
  const heading = page.getByRole("columnheader", { name: "Last modified" });
  const button = heading.getByRole("button");
  await button.click();
  await expect(heading).toHaveAttribute("aria-sort", "descending");
  await expect.poll(() => lastSort(server)).toBe("-lastUpdatedOnTS");
  await button.click();
  await expect(heading).toHaveAttribute("aria-sort", "ascending");
  await expect.poll(() => lastSort(server)).toBe("lastUpdatedOnTS");
  await page.getByRole("columnheader", { name: "Name" }).getByRole("button").click();
  await expect.poll(() => lastSort(server)).toBe("name");
});

test("emptying a search returns to the folder it was made from", async ({ page, api }) => {
  await statefulWorkspace(page, items);
  const clear = page.getByRole("button", { name: "Clear search", exact: true });
  await open(page, "folderId=reports&view=list");
  await expect(clear).toHaveCount(0);
  await find(page, "study");
  await expect(row(page, "Study A")).toBeVisible();
  // Another search keeps the folder the first was made from.
  await find(page, "nothing");
  await expect(page.locator("main .empty")).toHaveText("No items found.");
  await search(page).fill("");
  await search(page).press("Enter");
  await expect(page).toHaveURL(/folderId=reports/);
  await expect(page).not.toHaveURL(/search=|from=/);
  await expect(row(page, "Study C")).toBeVisible();
  await expect(row(page, "Study A")).toHaveCount(0);

  await find(page, "study");
  await clear.click();
  await expect(page).toHaveURL(/folderId=reports/);
  await expect(search(page)).toHaveValue("");
  await expect(search(page)).toBeFocused();
  await expect(clear).toHaveCount(0);
  await expect(row(page, "Study C")).toBeVisible();
});

test("the clear button empties text that was not searched for and leaves the listing", async ({ page, api }) => {
  const server = await statefulWorkspace(page, items);
  await open(page, "folderId=reports&view=list");
  await search(page).fill("stu");
  const read = server.listings().length;
  await page.getByRole("button", { name: "Clear search", exact: true }).click();
  await expect(search(page)).toHaveValue("");
  await search(page).press("Enter");
  await expect(row(page, "Study C")).toBeVisible();
  await expect(page).toHaveURL(/folderId=reports/);
  expect(server.listings().length).toBe(read);
});

test("an empty listing blames the filters only when there are some", async ({ page, api }) => {
  const server = await statefulWorkspace(page, items);
  const empty = page.locator("main .empty");
  await open(page, "folderId=home&view=list&resource_types=field");
  await expect(empty).toHaveText("No items match these filters.");
  await page.getByRole("button", { name: "Clear type filter" }).click();
  await expect(row(page, "Study A")).toBeVisible();
  server.items.get("c").folder = "home";
  await row(page, "Reports").getByRole("link", { name: "Reports", exact: true }).click();
  await expect(empty).toHaveText("No items found.");
});

test("deleting the last item of the last page shows the page before it", async ({ page, api }) => {
  await statefulWorkspace(page, Array.from({ length: 51 }, (_, i) => ({ id: `i${i}`, name: `Item ${String(i).padStart(2, "0")}` })));
  await open(page, "folderId=home&view=list&offset=50");
  await expect(row(page, "Item 50")).toBeVisible();
  await choose(page, "Item 50", "Delete");
  const dialog = page.locator("cedar-resource-dialog dialog");
  await expect(dialog).toContainText("Delete this template permanently? This cannot be undone.");
  await dialog.getByRole("button", { name: "Delete", exact: true }).click();
  await expect(row(page, "Item 49")).toBeVisible();
  await expect(page.locator(".paging")).toContainText("Displaying 1–50 of 50");
  await expect(page).not.toHaveURL(/offset=/);
});

test("a page past the end shows the last page with items", async ({ page, api }) => {
  await statefulWorkspace(page, Array.from({ length: 60 }, (_, i) => ({ id: `i${i}`, name: `Item ${String(i).padStart(2, "0")}` })));
  await open(page, "folderId=home&view=list&offset=500");
  await expect(row(page, "Item 59")).toBeVisible();
  await expect(page).toHaveURL(/offset=50(&|$)/);
  await expect(page.locator(".paging")).toContainText("Displaying 51–60 of 60");
  // An empty folder has no page before its first.
  await expect(row(page, "Item 49")).toHaveCount(0);
});

const denied = { status: 403, json: { errorKey: "noReadAccessToFolder", message: "You do not have read access to the folder", parameters: {} } };
test("a folder the person can no longer read says so and clears its items", async ({ page, api }) => {
  const server = await statefulWorkspace(page, items);
  await open(page, "folderId=reports&view=list");
  await expect(row(page, "Study C")).toBeVisible();
  server.refuse = ({ collection, id }) => (collection === "folders" && id === "reports" ? denied : null);
  await page.getByRole("button", { name: "Refresh workspace", exact: true }).click();
  await expect(page.getByRole("alert")).toContainText("You no longer have access to this folder.");
  await expect(page.locator(".explorer-item")).toHaveCount(0);
  await page.reload();
  await expect(page.getByRole("alert")).toContainText("You do not have access to this folder.");
});

test("a refresh that fails for another reason keeps the items", async ({ page, api }) => {
  const server = await statefulWorkspace(page, items);
  await open(page, "folderId=reports&view=list");
  server.refuse = ({ part }) => (part === "contents" ? { status: 503, json: { message: "Listing unavailable" } } : null);
  await page.getByRole("button", { name: "Refresh workspace", exact: true }).click();
  await expect(page.getByRole("alert")).toContainText("Listing unavailable");
  await expect(row(page, "Study C")).toBeVisible();
});

test("an item the person can no longer read says so when it is selected", async ({ page, api }) => {
  const server = await statefulWorkspace(page, items);
  await open(page);
  server.refuse = ({ id, part }) =>
    id === "a" && part === "report" ? { ...denied, json: { ...denied.json, errorKey: "noReadAccessToArtifact" } } : null;
  await row(page, "Study A").click();
  await expect(page.getByRole("alert")).toContainText("You no longer have access to this item.");
  await row(page, "Study B").click();
  await expect(info(page).getByRole("heading").first()).toHaveText("Study B");
  await expect(page.getByRole("alert")).toHaveCount(0);
});
