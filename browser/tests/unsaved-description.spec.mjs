import { test, expect } from "./fixtures.mjs";
import { statefulWorkspace, open, row, info, question, notice, choose, settled } from "./stateful-workspace.mjs";

// A description typed and not saved is lost with the item it describes, so whatever takes the item out of
// the Info panel asks first, in the words the dialogs use.
// The address keeps the item selected, for a Back to this listing, and otherwise stays as it was.
const listing = (page) => page.url().replace(/&selected=\w+/, "");
const items = [{ id: "one" }, { id: "two" }, { id: "reports", type: "folder", name: "Reports" }];
const description = (page) => info(page).getByRole("textbox", { name: "Description", exact: true });
async function typed(page) {
  await row(page, "one").click();
  await expect(description(page)).toBeEnabled();
  await description(page).fill("A new description");
}
const ways = {
  "selecting another item": (page) => row(page, "two").click(),
  "opening a folder": (page) => row(page, "Reports").getByRole("link", { name: "Reports", exact: true }).click(),
  "going Home": (page) => page.locator("nav.destinations").getByRole("link", { name: "Home", exact: true }).click(),
  "opening the shared items": (page) => page.locator("nav.destinations").getByRole("link", { name: "Shared with Me", exact: true }).click(),
  "refreshing": (page) => page.getByRole("button", { name: "Refresh workspace", exact: true }).click(),
  "searching": async (page) => {
    await page.locator("form.search input").fill("two");
    await page.locator("form.search input").press("Enter");
  },
  "filtering": (page) => page.getByRole("combobox", { name: "Version", exact: true }).selectOption("latest"),
  "sorting": (page) => page.getByRole("columnheader", { name: "Last modified" }).getByRole("button").click(),
  "closing the Info panel": (page) => page.getByRole("button", { name: "Collapse information", exact: true }).click(),
  "opening Rename": (page) => choose(page, "two", "Rename"),
};
for (const [way, leave] of Object.entries(ways)) test(`${way} asks before a typed description is lost`, async ({ page, api }) => {
  const server = await statefulWorkspace(page, items);
  // Home is elsewhere, so that going there leaves this folder.
  await open(page, way === "going Home" ? "folderId=reports&view=list" : undefined);
  if (way === "going Home") {
    server.put({ id: "one", folder: "reports" });
    await page.reload();
  }
  await typed(page);
  const address = listing(page);
  await leave(page);
  await expect(question(page)).toContainText("Discard unsaved changes?");
  await question(page).getByRole("button", { name: "Cancel", exact: true }).click();
  await expect(question(page)).toHaveCount(0);
  await expect(description(page)).toHaveValue("A new description");
  await expect(info(page).getByRole("heading").first()).toHaveText("one");
  expect(listing(page)).toBe(address);
  // The control goes back to the version still listed.
  if (way === "filtering") await expect(page.getByRole("combobox", { name: "Version", exact: true })).toHaveValue("all");
  await leave(page);
  await question(page).getByRole("button", { name: "Yes", exact: true }).click();
  await expect(question(page)).toHaveCount(0);
  await expect(page.getByText("A new description", { exact: true })).toHaveCount(0);
  expect(server.writes()).toEqual([]);
});

test("nothing asks once the description is saved, cancelled or typed back", async ({ page, api }) => {
  await statefulWorkspace(page, items);
  await open(page);
  await typed(page);
  await info(page).getByRole("button", { name: "Save", exact: true }).click();
  await expect(info(page).getByRole("button", { name: "Save", exact: true })).toHaveCount(0);
  await row(page, "two").click();
  await expect(info(page).getByRole("heading").first()).toHaveText("two");
  await description(page).fill("Another");
  await info(page).getByRole("button", { name: "Cancel", exact: true }).click();
  await row(page, "one").click();
  await expect(info(page).getByRole("heading").first()).toHaveText("one");
  await expect(description(page)).toHaveValue("A new description");
  await description(page).fill("Another");
  await description(page).fill("A new description");
  await row(page, "Reports").getByRole("link", { name: "Reports", exact: true }).click();
  await expect(page).toHaveURL(/folderId=reports/);
  await expect(question(page)).toHaveCount(0);
});

test("showing the same listing as a grid keeps the typed description and asks nothing", async ({ page, api }) => {
  await statefulWorkspace(page, items);
  await open(page);
  await typed(page);
  await page.getByRole("button", { name: "Grid view", exact: true }).click();
  await expect(page).not.toHaveURL(/view=list/);
  await expect(description(page)).toHaveValue("A new description");
  await expect(question(page)).toHaveCount(0);
});

test("Back asks before a typed description is lost, and stays when told to", async ({ page, api }) => {
  await statefulWorkspace(page, [...items, { id: "inner", folder: "reports" }]);
  await open(page);
  await row(page, "Reports").getByRole("link", { name: "Reports", exact: true }).click();
  await expect(row(page, "inner")).toBeVisible();
  await row(page, "inner").click();
  await expect(description(page)).toBeEnabled();
  await description(page).fill("A new description");
  await page.goBack();
  await question(page).getByRole("button", { name: "Cancel", exact: true }).click();
  await expect(description(page)).toHaveValue("A new description");
  await expect(page).toHaveURL(/folderId=reports/);
  // The router takes up the restored address a task after the browser shows it, and drops a Back that comes
  // in between. No one presses that fast.
  await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => setTimeout(resolve, 20))));
  await page.goBack();
  await question(page).getByRole("button", { name: "Yes", exact: true }).click();
  await expect(row(page, "one")).toBeVisible();
  await expect(page).toHaveURL(/folderId=home/);
});

test("the browser asks before a typed description is lost with the page", async ({ page, api }) => {
  await statefulWorkspace(page, items);
  await open(page);
  const asked = [];
  page.on("dialog", (dialog) => { asked.push(dialog.type()); void dialog.accept(); });
  await row(page, "one").click();
  await expect(description(page)).toBeEnabled();
  await page.reload();
  await settled(page);
  expect(asked).toEqual([]);
  await typed(page);
  await page.reload();
  await settled(page);
  expect(asked).toEqual(["beforeunload"]);
  // The profile is a page of its own.
  await typed(page);
  await page.locator(".header-menu summary").first().click();
  await page.getByRole("link", { name: "Profile", exact: true }).click();
  await expect(page).toHaveURL(/\/profile/);
  expect(asked).toEqual(["beforeunload", "beforeunload"]);
});

test("Move asks before it takes the described item away, and goes on when told to", async ({ page, api }) => {
  await statefulWorkspace(page, items);
  await open(page);
  await typed(page);
  await choose(page, "one", "Move");
  await question(page).getByRole("button", { name: "Yes", exact: true }).click();
  const dialog = page.locator("cedar-resource-dialog dialog");
  await dialog.getByRole("button", { name: "Reports", exact: true }).click();
  await dialog.getByRole("button", { name: "Move", exact: true }).click();
  await expect(notice(page)).toHaveText("Moved “one” to Reports.");
});
