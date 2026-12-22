import { comparePixels } from "./browser-tags.mjs";
import { test, expect } from "./fixtures.mjs";

const tree = (page) => page.getByRole("tree", { name: "Categories", exact: true });
const item = (page, name) => tree(page).getByRole("treeitem", { name, exact: true });
const writes = (api) => api.requests.filter((r) => r.method !== "GET");
async function open(page, name) {
  await page.goto("/categories");
  await expect(item(page, "All categories")).toBeVisible();
  if (name) {
    await item(page, name).click();
    await expect(page.getByRole("heading", { level: 2, name, exact: true })).toBeVisible();
    await expect(page.getByRole("table", { name: "People and groups with a role on this category" })).toBeVisible();
  }
}

test("the actions menu opens the page, which asks for a category to be selected", async ({ page, api }) => {
  await page.goto("/groups");
  await page.locator('header.topbar summary[aria-label="Actions menu"]').click();
  await page.getByRole("link", { name: "Categories", exact: true }).click();
  await expect(page).toHaveURL(/\/categories$/);
  await expect(page).toHaveTitle(/Categories/);
  await expect(page.getByText("Select a category to view its details")).toBeVisible();
  await expect(page.getByRole("alert")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Reload categories", exact: true })).toHaveCount(0);
  expect(writes(api)).toEqual([]);
});

test("the tree is one Tab stop that the arrow keys move through", async ({ page, api }) => {
  await open(page);
  await expect(tree(page).getByRole("treeitem")).toHaveText(["All categories", "Archive", "Biology"]);
  await page.getByRole("textbox", { name: "Find a category", exact: true }).press("Tab");
  await expect(item(page, "All categories")).toBeFocused();
  await page.keyboard.press("End");
  await expect(item(page, "Biology")).toBeFocused();
  await expect(item(page, "Biology")).toHaveAttribute("aria-expanded", "false");
  await page.keyboard.press("ArrowRight");
  await expect(item(page, "Biology")).toHaveAttribute("aria-expanded", "true");
  await page.keyboard.press("ArrowRight");
  await expect(item(page, "Assays")).toBeFocused();
  await expect(item(page, "Assays")).toHaveAttribute("aria-level", "3");
  await page.keyboard.press("Enter");
  await expect(item(page, "Assays")).toHaveAttribute("aria-selected", "true");
  await expect(page.getByText("In Biology", { exact: true })).toBeVisible();
  await page.keyboard.press("ArrowLeft");
  await expect(item(page, "Biology")).toBeFocused();
  await page.keyboard.press("ArrowLeft");
  await expect(item(page, "Assays")).toHaveCount(0);
  await page.keyboard.press("Home");
  await expect(item(page, "All categories")).toBeFocused();
  expect(writes(api)).toEqual([]);
});

test("a search shows the matching categories beneath the ones that hold them", async ({ page, api }) => {
  await open(page);
  const search = page.getByRole("textbox", { name: "Find a category", exact: true });
  await search.fill("ASS");
  await expect(tree(page).getByRole("treeitem")).toHaveText(["All categories", "Biology", "Assays"]);
  await search.fill("nothing");
  await expect(page.getByText("No category matches.", { exact: true })).toBeVisible();
  await search.fill("");
  await expect(tree(page).getByRole("treeitem")).toHaveCount(3);
  expect(writes(api)).toEqual([]);
});

test("a manager renames a category, adds one beneath it and deletes that", async ({ page, api }) => {
  await open(page, "Biology");
  const save = page.getByRole("button", { name: "Save", exact: true });
  await expect(save).toBeDisabled();
  const name = page.getByRole("textbox", { name: "Name", exact: true });
  await name.fill("Life sciences");
  await page.getByRole("textbox", { name: "Description", exact: true }).fill("Living things");
  await save.click();
  await expect(item(page, "Life sciences")).toBeVisible();
  await expect(page.locator(".toast")).toContainText("Category saved.");
  await expect(save).toBeDisabled();
  expect(writes(api).at(-1)).toMatchObject({
    method: "PATCH",
    path: "/api/resource/categories/biology",
    body: { "schema:name": "Life sciences", "schema:description": "Living things" },
    revision: '"fixture-revision"',
  });

  const child = page.getByRole("textbox", { name: "Add a subcategory", exact: true });
  await child.fill("Assays");
  await child.press("Enter");
  await expect(page.getByRole("alert")).toBeVisible();
  await expect(child).toHaveValue("Assays");
  await child.fill("Genomics");
  await child.press("Enter");
  await expect(page.getByRole("alert")).toHaveCount(0);
  await expect(child).toHaveValue("");
  await expect(child).toBeFocused();
  expect(writes(api).at(-1).body).toEqual({
    "schema:name": "Genomics",
    "schema:description": "",
    parentCategoryId: "biology",
  });

  // A category that still holds another is refused, and the page stays usable.
  await page.getByRole("button", { name: "Delete category", exact: true }).click();
  await page.locator("dialog.confirmation-dialog").getByRole("button", { name: "Yes", exact: true }).click();
  const refused = page.getByRole("alert");
  await expect(refused).toContainText("can not be deleted");
  const introduction = await page.locator("main > header").boundingBox();
  const message = await refused.boundingBox();
  expect(message.y - (introduction.y + introduction.height), "the message stands apart from the introduction").toBeGreaterThanOrEqual(8);
  await expect(page.getByRole("button", { name: "Reload categories", exact: true })).toHaveCount(0);

  await item(page, "Life sciences").press("ArrowRight");
  await item(page, "Genomics").click();
  await page.getByRole("button", { name: "Delete category", exact: true }).click();
  const confirm = page.locator("dialog.confirmation-dialog");
  await expect(confirm).toContainText("Delete category “Genomics”?");
  await confirm.getByRole("button", { name: "Yes", exact: true }).click();
  await expect(item(page, "Genomics")).toHaveCount(0);
  await expect(page.getByRole("heading", { level: 2, name: "Life sciences", exact: true })).toBeVisible();
  expect(writes(api).at(-1)).toMatchObject({ method: "DELETE", path: "/api/resource/categories/genomics" });
});

test("a manager opens a category to Everyone, who may only be a Classifier", async ({ page, api, browserName }) => {
  api.everyone = true;
  await open(page, "Biology");
  const roles = page.getByRole("table");
  await expect(roles.getByRole("row")).toHaveCount(4);
  if (comparePixels() && browserName === "chromium") {
    await page.mouse.move(0, 0);
    await expect(page.locator("#categories-page")).toHaveScreenshot("categories-page.png");
    await page.setViewportSize({ width: 390, height: 844 });
    await expect(page.locator("#categories-page")).toHaveScreenshot("categories-page-narrow.png");
    await page.setViewportSize({ width: 1440, height: 900 });
  }
  const person = page.getByRole("combobox", { name: "User or group", exact: true });
  await person.fill("Everyone");
  await person.press("Enter");
  await expect(page.getByRole("combobox", { name: "Role", exact: true }).getByRole("option")).toHaveText(["Classifier"]);
  await page.locator("cedar-category-access").getByRole("button", { name: "Add", exact: true }).click();
  await expect(roles.getByRole("row")).toHaveCount(5);
  await expect(roles.getByRole("combobox", { name: "Role for Everyone", exact: true })).toHaveValue("classifier");
  expect(writes(api).at(-1)).toMatchObject({
    method: "PUT",
    path: "/api/resource/categories/biology/permissions",
    body: {
      userPermissions: [{ user: { "@id": "collaborator" }, role: "classifier" }],
      groupPermissions: [
        { group: { "@id": "team" }, role: "editor" },
        { group: { "@id": "everyone" }, role: "classifier" },
      ],
    },
  });

  await roles.getByRole("button", { name: "Remove direct role for Everyone", exact: true }).click();
  await page.locator("dialog.confirmation-dialog").getByRole("button", { name: "Yes", exact: true }).click();
  await expect(roles.getByRole("row")).toHaveCount(4);
});

test("someone without a role on a category reads it and changes nothing", async ({ page, api }) => {
  await open(page, "Archive");
  await expect(page.getByRole("textbox", { name: "Name", exact: true })).toHaveJSProperty("readOnly", true);
  for (const name of ["Save", "Add", "Delete category"])
    await expect(page.getByRole("button", { name, exact: true })).toHaveCount(0);
  await expect(page.getByRole("textbox", { name: "Add a subcategory", exact: true })).toHaveCount(0);
  await expect(page.getByRole("combobox", { name: "Role for Research team", exact: true })).toBeDisabled();
  // An ordinary user may not add a top-level category either.
  await item(page, "All categories").click();
  await expect(page.getByRole("textbox", { name: "Add a category", exact: true })).toHaveCount(0);
  await expect(page.getByRole("table")).toHaveCount(0);
  expect(writes(api)).toEqual([]);
});
