import { test, expect } from "./fixtures.mjs";
import { focusedControl } from "./focus.mjs";
import { statefulWorkspace, open, row, info, notice, question, settled, choose } from "./stateful-workspace.mjs";

const items = [
  { id: "one", name: "One" }, { id: "two", name: "Two" }, { id: "three", name: "Three" },
  { id: "reports", type: "folder", name: "Reports" }, { id: "archive", type: "folder", name: "Archive" },
];
const dialog = (page) => page.locator("cedar-resource-dialog dialog");
const button = (page, name) => dialog(page).getByRole("button", { name, exact: true });
const name = (page) => dialog(page).getByLabel("Name", { exact: true });
async function newFolder(page) {
  await page.locator(".new-menu summary").click();
  await page.locator(".new-menu").getByRole("button", { name: "Folder", exact: true }).click();
}
const toggle = (page, item) => row(page, item).click({ modifiers: ["ControlOrMeta"] });

test("a new folder whose name is taken says so and can be renamed and created at once", async ({ page, api }) => {
  const server = await statefulWorkspace(page, items);
  await open(page);
  await newFolder(page);
  await name(page).fill("Reports");
  await button(page, "Create").click();
  const taken = "This folder already contains an item named “Reports”. Enter another name.";
  await expect(dialog(page).getByRole("alert")).toHaveText(taken);
  await expect(name(page)).toHaveAttribute("aria-invalid", "true");
  await expect(button(page, "Create")).toBeEnabled();
  await expect(button(page, "Retry")).toHaveCount(0);
  await name(page).fill("Reports 2026");
  await expect(dialog(page).getByRole("alert")).toHaveCount(0);
  await button(page, "Create").click();
  await expect(notice(page)).toHaveText("Created “Reports 2026” in Home.");
  await expect(row(page, "Reports 2026")).toHaveAttribute("aria-selected", "true");
  await expect(info(page).getByRole("heading").first()).toHaveText("Reports 2026");
  expect(server.writes()).toHaveLength(2);
});

test("a folder name says which character it cannot have, and takes ordinary punctuation", async ({ page, api }) => {
  const server = await statefulWorkspace(page, items);
  await open(page);
  await newFolder(page);
  await name(page).fill("Labs/2026");
  await button(page, "Create").click();
  await expect(dialog(page).getByRole("alert")).toHaveText("A folder name cannot contain “/”.");
  await name(page).fill("R&D: Étude (2026) + 50% #1");
  await expect(dialog(page).getByRole("alert")).toHaveCount(0);
  await button(page, "Create").click();
  await expect(row(page, "R&D: Étude (2026) + 50% #1")).toBeVisible();
  expect(server.writes()).toHaveLength(1);
});

test("Rename refuses a taken folder name, and keeps the renamed item selected and focused", async ({ page, api }) => {
  await statefulWorkspace(page, items);
  await open(page);
  await choose(page, "Reports", "Rename");
  await expect(button(page, "Rename")).toBeDisabled();
  await name(page).fill("Archive");
  await button(page, "Rename").click();
  await expect(dialog(page).getByRole("alert")).toHaveText("This folder already contains an item named “Archive”. Enter another name.");
  await name(page).fill("Reports");
  await expect(button(page, "Rename")).toBeDisabled();
  await name(page).fill("Zebra reports");
  await button(page, "Rename").click();
  await expect(notice(page)).toHaveText("Saved.");
  await expect(row(page, "Zebra reports")).toHaveAttribute("aria-selected", "true");
  await expect(info(page).getByRole("heading").first()).toHaveText("Zebra reports");
  await expect.poll(() => focusedControl(page)).toMatch(/^row "Folder Zebra reports/);
});

test("an item renamed onto another page is shown there", async ({ page, api }) => {
  await statefulWorkspace(page, Array.from({ length: 120 }, (_, i) => ({ id: `i${i}`, name: `Item ${String(i).padStart(3, "0")}` })));
  await open(page);
  await choose(page, "Item 003", "Rename");
  await name(page).fill("Zebra");
  await button(page, "Rename").click();
  await expect(row(page, "Zebra")).toBeInViewport();
  await expect(row(page, "Zebra")).toHaveAttribute("aria-selected", "true");
  await expect(page).toHaveURL(/offset=100/);
});

test("Move and Copy name the item and the folder it went to", async ({ page, api }) => {
  await statefulWorkspace(page, [...items, { id: "old", name: "Old", folder: "archive" }]);
  await open(page);
  await choose(page, "One", "Move");
  // The item is in this folder already.
  await expect(button(page, "Move")).toBeDisabled();
  await button(page, "Reports").click();
  await button(page, "Move").click();
  await expect(notice(page)).toHaveText("Moved “One” to Reports.");
  await expect(row(page, "One")).toHaveCount(0);
  await choose(page, "Two", "Copy");
  await button(page, "Copy").click();
  await expect(notice(page)).toHaveText("Created “Two (copy)” in Home.");
  await expect(row(page, "Two (copy)")).toHaveAttribute("aria-selected", "true");
  await choose(page, "Two", "Copy");
  await button(page, "Archive").click();
  await button(page, "Copy").click();
  await expect(notice(page)).toHaveText("Created “Two (copy)” in Archive.");
});

test("a second copy gets a name of its own, in whichever folder it goes to", async ({ page, api }) => {
  const server = await statefulWorkspace(page, [...items, { id: "old", name: "Two (copy)", folder: "archive" }, { id: "older", name: "Two (copy 2)", folder: "archive" }]);
  await open(page);
  const copyName = dialog(page).getByLabel("Name of copy", { exact: true });
  for (const made of ["Two (copy)", "Two (copy 2)", "Two (copy 3)"]) {
    await choose(page, "Two", "Copy");
    await expect(copyName).toHaveValue(made);
    await button(page, "Copy").click();
    await expect(notice(page)).toHaveText(`Created “${made}” in Home.`);
  }
  // The suggestion follows the destination while nobody has typed a name, and closing asks nothing.
  await choose(page, "Two", "Copy");
  await expect(copyName).toHaveValue("Two (copy 4)");
  await button(page, "Reports").click();
  await expect(copyName).toHaveValue("Two (copy)");
  await dialog(page).locator(".breadcrumbs").getByRole("button").first().click();
  await expect(copyName).toHaveValue("Two (copy 4)");
  await button(page, "Archive").click();
  await expect(copyName).toHaveValue("Two (copy 3)");
  await button(page, "Cancel").click();
  await expect(dialog(page)).toHaveCount(0);
  await expect(question(page)).toHaveCount(0);
  await choose(page, "Two", "Copy");
  await copyName.fill("Two for Archive");
  await button(page, "Archive").click();
  await expect(dialog(page).locator(".breadcrumbs").getByRole("button", { name: "Archive", exact: true })).toBeVisible();
  await expect(copyName).toHaveValue("Two for Archive");
  // A folder whose items cannot be read still takes a copy, under the plain suggestion.
  await button(page, "Cancel").click();
  await question(page).getByRole("button", { name: "Yes", exact: true }).click();
  await expect(dialog(page)).toHaveCount(0);
  await page.route("**/contents?sort=-createdOnTS&**", (route) => route.fulfill({ status: 500, json: {} }));
  await choose(page, "Two", "Copy");
  await expect(copyName).toHaveValue("Two (copy)");
  await expect(dialog(page).getByRole("alert")).toHaveCount(0);
  await expect(button(page, "Copy")).toBeEnabled();
  expect(server.writes()).toHaveLength(3);
});

test("Rename opens with the name selected, so typing replaces it", async ({ page, api }) => {
  await statefulWorkspace(page, items);
  await open(page);
  await choose(page, "One", "Rename");
  await expect(name(page)).toBeFocused();
  const chosen = () => name(page).evaluate((field) => field.value.slice(field.selectionStart, field.selectionEnd));
  await expect.poll(chosen).toBe("One");
  await page.keyboard.type("First");
  await expect(name(page)).toHaveValue("First");
  await button(page, "Rename").click();
  await expect(row(page, "First")).toHaveAttribute("aria-selected", "true");
});

test("New folder says where the folder will go when the page shows no folder, and only then", async ({ page, api }) => {
  await statefulWorkspace(page, items);
  const place = dialog(page).getByText("The folder will be created in Home.", { exact: true });
  await open(page);
  await newFolder(page);
  await expect(name(page)).toBeFocused();
  await expect(place).toHaveCount(0);
  await expect(name(page)).not.toHaveAttribute("aria-describedby");
  await button(page, "Cancel").click();
  await open(page, "folderId=reports&view=list");
  await newFolder(page);
  await expect(name(page)).toBeFocused();
  await expect(place).toHaveCount(0);
  await button(page, "Cancel").click();
  for (const query of ["search=One&view=list", "search=One&from=reports&view=list", "sharing=shared-with-me&view=list"]) {
    await open(page, query);
    await newFolder(page);
    await expect(place).toBeVisible();
    await expect(name(page)).toHaveAccessibleDescription("The folder will be created in Home.");
    await button(page, "Cancel").click();
  }
  await newFolder(page);
  await name(page).fill("From a list");
  await button(page, "Create").click();
  await expect(notice(page)).toHaveText("Created “From a list” in Home.");
});

test("Move into a folder that has the name says so and lets another be chosen", async ({ page, api }) => {
  await statefulWorkspace(page, [...items, { id: "other", type: "folder", name: "Reports", folder: "archive" }]);
  await open(page);
  await choose(page, "Reports", "Move");
  await button(page, "Archive").click();
  await button(page, "Move").click();
  await expect(dialog(page).getByRole("alert")).toHaveText("The destination folder already contains an item named “Reports”. Choose another folder.");
  await expect(button(page, "Retry")).toHaveCount(0);
  await expect(button(page, "Move")).toBeEnabled();
});

test("the whole selection moves, from the toolbar and from a selected item's menu", async ({ page, api }) => {
  const server = await statefulWorkspace(page, items);
  await open(page);
  const move = page.locator(".selection-move");
  await expect(move).toHaveCount(0);
  await row(page, "One").click();
  await expect(move).toHaveAccessibleName("Move (1)");
  await toggle(page, "Two");
  await expect(move).toHaveAccessibleName("Move (2)");
  await move.click();
  await expect(dialog(page)).toContainText("One");
  await expect(dialog(page)).toContainText("Two");
  await expect(button(page, "Move")).toBeDisabled();
  await button(page, "Reports").click();
  await button(page, "Move").click();
  await expect(notice(page)).toHaveText("Moved 2 items to Reports.");
  await expect(row(page, "One")).toHaveCount(0);
  await expect(row(page, "Two")).toHaveCount(0);
  await expect(row(page, "Three")).toBeVisible();
  expect(server.items.get("one").folder).toBe("reports");
  expect(server.items.get("two").folder).toBe("reports");

  await row(page, "Three").click();
  await toggle(page, "Reports");
  await page.getByRole("button", { name: "Actions for Three", exact: true }).click();
  await page.locator(".resource-menu").getByRole("button", { name: "Move (2)", exact: true }).click();
  await button(page, "Archive").click();
  await button(page, "Move").click();
  await expect(notice(page)).toHaveText("Moved 2 items to Archive.");
  // An item outside the selection moves alone.
  expect(server.items.get("reports").folder).toBe("archive");
});

test("a paste works as soon as its folder opens, and selects what it moved", async ({ page, api }) => {
  const server = await statefulWorkspace(page, items);
  await open(page);
  await row(page, "One").click();
  await toggle(page, "Two");
  await page.keyboard.press("ControlOrMeta+x");
  let release;
  const held = new Promise((resolve) => (release = resolve));
  server.hold = ({ id }) => (id === "reports" ? held : undefined);
  await row(page, "Reports").getByRole("link", { name: "Reports", exact: true }).click();
  await expect(page).toHaveURL(/folderId=reports/);
  await page.keyboard.press("ControlOrMeta+v");
  expect(server.writes()).toEqual([]);
  release();
  await expect(notice(page)).toHaveText("Moved 2 items to Reports.");
  for (const item of ["One", "Two"]) await expect(row(page, item)).toHaveAttribute("aria-selected", "true");
});

test("a paste into a folder that takes no items moves nothing", async ({ page, api }) => {
  const server = await statefulWorkspace(page, [...items, { id: "closed", type: "folder", name: "Closed", capabilities: ["readResource"] }]);
  await open(page);
  await row(page, "One").click();
  await page.keyboard.press("ControlOrMeta+x");
  await row(page, "Closed").getByRole("link", { name: "Closed", exact: true }).click();
  await settled(page);
  await page.keyboard.press("ControlOrMeta+v");
  await page.waitForTimeout(300);
  expect(server.writes()).toEqual([]);
});

test("New says why it is off in a folder the person can only view, and nothing elsewhere", async ({ page, api }) => {
  await statefulWorkspace(page, [...items, { id: "closed", type: "folder", name: "Closed", capabilities: ["readResource"] }]);
  const note = page.getByText("You can view this folder but cannot add items to it.", { exact: true });
  await open(page, "folderId=closed&view=list");
  await page.locator(".new-menu summary").click();
  await expect(note).toBeVisible();
  await expect(page.locator(".new-menu").getByRole("button", { name: "Folder", exact: true })).toBeDisabled();
  await open(page);
  await page.locator(".new-menu summary").click();
  await expect(page.locator(".new-menu").getByRole("button", { name: "Folder", exact: true })).toBeEnabled();
  await expect(note).toHaveCount(0);
});

test("Publish says that the version is final, and Delete that it is permanent", async ({ page, api }) => {
  await statefulWorkspace(page, items);
  await open(page);
  await choose(page, "One", "Publish");
  await expect(dialog(page)).toContainText("A published version can no longer be changed.");
  await expect(button(page, "Publish")).toBeEnabled();
  await button(page, "Cancel").click();
  await choose(page, "One", "Delete");
  await expect(dialog(page)).toContainText("Delete this template permanently? This cannot be undone.");
  await expect(button(page, "Delete")).toBeEnabled();
  await button(page, "Cancel").click();
  await row(page, "One").click();
  await page.getByRole("button", { name: "Delete (1)", exact: true }).click();
  await expect(page.getByRole("dialog")).toContainText("Delete this item permanently? This cannot be undone.");
});

test("Delete for one item is red, as it is for several, and other actions keep the primary color", async ({ page, api }) => {
  await statefulWorkspace(page, items);
  await open(page);
  const color = (value) => page.evaluate((css) => {
    const probe = document.createElement("span");
    probe.style.color = css;
    document.body.append(probe);
    const found = getComputedStyle(probe).color;
    probe.remove();
    return found;
  }, value);
  await choose(page, "One", "Delete");
  await page.mouse.move(0, 0);
  await expect(button(page, "Delete")).toHaveCSS("color", await color("var(--cedar-status-error-text)"));
  await expect(button(page, "Delete")).toHaveCSS("background-color", await color("var(--cedar-status-error-surface)"));
  await button(page, "Delete").hover();
  await expect(button(page, "Delete")).toHaveCSS("background-color", await color("var(--cedar-status-error-text)"));
  await button(page, "Cancel").click();
  await choose(page, "One", "Copy");
  await page.mouse.move(0, 0);
  await expect(button(page, "Copy")).toHaveCSS("background-color", await color("var(--cedar-color-primary)"));
});

test("Delete says that a template has instances before it asks, with their number", async ({ page, api }) => {
  const server = await statefulWorkspace(page, [...items, { id: "used", name: "Used", instances: 3 }, { id: "once", name: "Once", instances: 1 }]);
  await open(page);
  await choose(page, "Used", "Delete");
  await expect(dialog(page)).toContainText("This template has 3 instances and cannot be deleted. Delete the instances first.");
  await expect(dialog(page)).not.toContainText("permanently?");
  await expect(button(page, "Delete")).toBeDisabled();
  await button(page, "Cancel").click();
  await choose(page, "Once", "Delete");
  await expect(dialog(page)).toContainText("This template has 1 instance and cannot be deleted. Delete the instance first.");
  await button(page, "Cancel").click();
  await expect(question(page)).toHaveCount(0);
  expect(server.writes()).toEqual([]);
});

test("on a phone each row keeps its menu in view, and a tap brings the item's details into view", async ({ page, api }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await statefulWorkspace(page, [...items, { id: "long", name: "Cancer Study Metadata Template for Imaging Cohorts" }]);
  await open(page);
  const table = page.locator(".table-scroll");
  expect(await table.evaluate((el) => el.scrollWidth - el.clientWidth)).toBe(0);
  await expect(page.getByRole("columnheader", { name: "Version" })).toHaveCount(0);
  const menu = page.getByRole("button", { name: "Actions for One", exact: true });
  const box = await menu.boundingBox();
  expect(box.x + box.width).toBeLessThanOrEqual(390);
  // Nothing shows a shortened name in full without a pointer, so the name wraps.
  const long = row(page, "Cancer Study Metadata Template for Imaging Cohorts").getByRole("link").first();
  expect(await long.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(0);
  const heading = info(page).getByRole("heading").first();
  if (await info(page).count() === 0) await page.getByRole("button", { name: "Expand information", exact: true }).click();
  await row(page, "One").locator(".resource-icon").click();
  await expect(heading).toHaveText("One");
  await expect(heading).toBeInViewport();
});
