import { comparePixels } from "./browser-tags.mjs";
import { test, expect, dashboard } from "./fixtures.mjs";

async function open(page) {
  await dashboard(page);
  await page.locator("tbody tr").first().press("Enter");
  const info = page.getByRole("complementary", { name: "Resource information" });
  await info.getByRole("tab", { name: "Categories", exact: true }).click();
  return info;
}
const changes = (api) => api.requests.filter((r) => r.path.includes("-categories"));

test("a category is added by search and removed, and each change is saved at once", async ({ page, api, browserName }) => {
  api.categoryTree = {
    "@id": "categories",
    resourceType: "category",
    "schema:name": "CEDAR",
    currentUserPermissions: { owner: false, capabilities: ["readCategory"] },
    children: [
      {
        "@id": "biology",
        resourceType: "category",
        "schema:name": "Biology",
        currentUserPermissions: { owner: false, capabilities: ["readCategory", "attachCategory", "detachCategory"] },
        children: [
          { "@id": "assays", resourceType: "category", "schema:name": "Assays", currentUserPermissions: { owner: false, capabilities: ["readCategory", "attachCategory", "detachCategory"] }, children: [] },
          { "@id": "genomics", resourceType: "category", "schema:name": "Genomics", currentUserPermissions: { owner: false, capabilities: ["readCategory", "attachCategory", "detachCategory"] }, children: [] },
        ],
      },
      { "@id": "archive", resourceType: "category", "schema:name": "Archive", currentUserPermissions: { owner: false, capabilities: ["readCategory"] }, children: [] },
    ],
  };
  api.categories = ["archive"];
  const info = await open(page);
  const panel = info.getByRole("tabpanel");
  await expect(panel.getByRole("listitem")).toHaveText(["Archive"]);
  // Archive may be read and not used, so it has no Remove and is not offered.
  await expect(panel.getByRole("button")).toHaveCount(0);
  const search = panel.getByRole("combobox", { name: "Add a category", exact: true });
  await search.fill("a");
  await expect(panel.getByRole("option")).toHaveText(["Biology / Assays"]);
  await search.press("Enter");
  await expect(panel.getByRole("listitem")).toHaveText(["Archive", "Biology / Assays"]);
  await expect(page.locator(".toast")).toContainText("Category “Biology / Assays” added.");
  await expect(search).toBeFocused();
  await expect(search).toHaveValue("");
  expect(changes(api).at(-1)).toMatchObject({
    method: "POST",
    path: "/api/resource/command/attach-categories",
    body: { artifactId: "template", categoryIds: ["assays"] },
  });
  if (comparePixels() && browserName === "chromium") {
    await page.mouse.move(0, 0);
    await expect(info).toHaveScreenshot("information-categories.png");
  }

  await panel.getByRole("button", { name: "Remove category Biology / Assays", exact: true }).press("Enter");
  await expect(panel.getByRole("listitem")).toHaveText(["Archive"]);
  await expect(search).toBeFocused();
  expect(changes(api)).toHaveLength(2);
  expect(changes(api).at(-1).path).toBe("/api/resource/command/detach-categories");
});

test("removing one category leaves focus on the search, not on another category's button", async ({ page, api }) => {
  api.categoryTree = {
    "@id": "categories",
    resourceType: "category",
    "schema:name": "CEDAR",
    currentUserPermissions: { owner: false, capabilities: ["readCategory"] },
    children: [
      { "@id": "biology", resourceType: "category", "schema:name": "Biology", currentUserPermissions: { owner: false, capabilities: ["readCategory", "attachCategory", "detachCategory"] }, children: [] },
      { "@id": "clinical", resourceType: "category", "schema:name": "Clinical", currentUserPermissions: { owner: false, capabilities: ["readCategory", "attachCategory", "detachCategory"] }, children: [] },
    ],
  };
  api.categories = ["biology", "clinical"];
  const panel = (await open(page)).getByRole("tabpanel");
  await panel.getByRole("button", { name: "Remove category Biology", exact: true }).press("Enter");
  await expect(panel.getByRole("listitem")).toHaveText(["Clinical"]);
  await expect(panel.getByRole("combobox", { name: "Add a category", exact: true })).toBeFocused();
});

test("a category and its subcategory can both be added, and removing one leaves the other", async ({ page, api }) => {
  api.categoryTree = {
    "@id": "categories",
    resourceType: "category",
    "schema:name": "CEDAR",
    currentUserPermissions: { owner: false, capabilities: ["readCategory"] },
    children: [
      {
        "@id": "biology",
        resourceType: "category",
        "schema:name": "Biology",
        currentUserPermissions: { owner: false, capabilities: ["readCategory", "attachCategory", "detachCategory"] },
        children: [
          { "@id": "assays", resourceType: "category", "schema:name": "Assays", currentUserPermissions: { owner: false, capabilities: ["readCategory", "attachCategory", "detachCategory"] }, children: [] },
        ],
      },
      { "@id": "clinical", resourceType: "category", "schema:name": "Clinical", currentUserPermissions: { owner: false, capabilities: ["readCategory", "attachCategory", "detachCategory"] }, children: [] },
    ],
  };
  api.categories = ["biology"];
  const panel = (await open(page)).getByRole("tabpanel");
  await expect(panel.getByRole("listitem")).toHaveText(["Biology"]);
  const search = panel.getByRole("combobox", { name: "Add a category", exact: true });
  await search.fill("assays");
  await expect(panel.getByRole("option")).toHaveText(["Biology / Assays"]);
  await search.press("Enter");
  await expect(panel.getByRole("listitem")).toHaveText(["Biology", "Biology / Assays"]);
  await expect(page.locator(".toast")).toContainText("Category “Biology / Assays” added.");
  await panel.getByRole("button", { name: "Remove category Biology", exact: true }).click();
  await expect(panel.getByRole("listitem")).toHaveText(["Biology / Assays"]);
  // The category above an attached one is offered again.
  await search.fill("biology");
  await expect(panel.getByRole("option")).toHaveText(["Biology"]);
  await search.press("Enter");
  await expect(panel.getByRole("listitem")).toHaveText(["Biology", "Biology / Assays"]);
});

test("someone who may not edit the artifact sees its categories and no control", async ({ page, api }) => {
  api.readonly = true;
  api.categories = ["biology"];
  const panel = (await open(page)).getByRole("tabpanel");
  await expect(panel.getByRole("listitem")).toHaveText(["Biology"]);
  await expect(panel.getByRole("button")).toHaveCount(0);
  await expect(panel.getByRole("combobox")).toHaveCount(0);
});

test("an artifact without categories says so, and a refused change keeps what was shown", async ({ page, api }) => {
  const panel = (await open(page)).getByRole("tabpanel");
  await expect(panel).toContainText("No categories");
  await expect(panel.getByRole("alert")).toHaveCount(0);
  await expect(panel.getByRole("button", { name: "Retry", exact: true })).toHaveCount(0);
  const refuse = (route) => route.fulfill({ status: 403, json: { message: "You may not use this category." } });
  await page.route("**/command/attach-categories", refuse);
  await panel.getByRole("combobox").fill("biology");
  await panel.getByRole("option", { name: "Biology", exact: true }).click();
  await expect(panel.getByRole("alert")).toBeVisible();
  await expect(panel).toContainText("No categories");
  await expect(panel.getByRole("combobox")).toBeDisabled();
  await page.unroute("**/command/attach-categories", refuse);
  await panel.getByRole("button", { name: "Retry", exact: true }).click();
  await expect(panel.getByRole("alert")).toHaveCount(0);
  await expect(panel.getByRole("combobox")).toBeEnabled();
});

test("an unsaved description survives a look at the categories", async ({ page, api }) => {
  const info = await open(page);
  await info.getByRole("tab", { name: "Details", exact: true }).click();
  await info.getByRole("textbox", { name: "Description", exact: true }).fill("Draft text");
  await info.getByRole("tab", { name: "Categories", exact: true }).click();
  await info.getByRole("tab", { name: "Details", exact: true }).click();
  await expect(info.getByRole("textbox", { name: "Description", exact: true })).toHaveValue("Draft text");
});
