import { comparePixels } from "./browser-tags.mjs";
import { categoryTree, test, expect } from "./fixtures.mjs";

const tree = (page) => page.getByRole("tree", { name: "Categories", exact: true });
const item = (page, name) => tree(page).getByRole("treeitem", { name, exact: true });
const writes = (api) => api.requests.filter((r) => r.method !== "GET");
async function open(page, name) {
  await page.goto("/categories");
  await expect(item(page, "Biology")).toBeVisible();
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
  await expect(tree(page).getByRole("treeitem")).toHaveText(["Archive", "Biology"]);
  await page.getByRole("textbox", { name: "Find a category", exact: true }).press("Tab");
  await expect(item(page, "Archive")).toBeFocused();
  await page.keyboard.press("End");
  await expect(item(page, "Biology")).toBeFocused();
  await expect(item(page, "Biology")).toHaveAttribute("aria-expanded", "false");
  await page.keyboard.press("ArrowRight");
  await expect(item(page, "Biology")).toHaveAttribute("aria-expanded", "true");
  await page.keyboard.press("ArrowRight");
  await expect(item(page, "Assays")).toBeFocused();
  await expect(item(page, "Assays")).toHaveAttribute("aria-level", "2");
  await page.keyboard.press("Enter");
  await expect(item(page, "Assays")).toHaveAttribute("aria-selected", "true");
  await expect(page.getByText("In Biology", { exact: true })).toBeVisible();
  await page.keyboard.press("ArrowLeft");
  await expect(item(page, "Biology")).toBeFocused();
  await page.keyboard.press("ArrowLeft");
  await expect(item(page, "Assays")).toHaveCount(0);
  await page.keyboard.press("Home");
  await expect(item(page, "Archive")).toBeFocused();
  expect(writes(api)).toEqual([]);
});

test("typing the start of a name moves through the tree", async ({ page, api }) => {
  await open(page);
  await page.getByRole("textbox", { name: "Find a category", exact: true }).press("Tab");
  await page.keyboard.press("b");
  await expect(item(page, "Biology")).toBeFocused();
  await page.keyboard.press("ArrowRight");
  await page.keyboard.type("assa");
  await expect(item(page, "Assays")).toBeFocused();
  await expect(tree(page).locator("[aria-selected=true]")).toHaveCount(0);
  expect(writes(api)).toEqual([]);
});

test("a search shows the matching categories beneath the ones that hold them", async ({ page, api }) => {
  await open(page);
  const search = page.getByRole("textbox", { name: "Find a category", exact: true });
  await search.fill("ASS");
  await expect(tree(page).getByRole("treeitem")).toHaveText(["Biology", "Assays"]);
  await search.fill("nothing");
  await expect(page.getByText("No category matches.", { exact: true })).toBeVisible();
  await search.fill("");
  await expect(tree(page).getByRole("treeitem")).toHaveCount(2);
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
  await expect(page.locator(".access-banner")).toContainText("You can attach this category through the REST API");
  await expect(page.locator(".access-banner")).toContainText("You hold the Manager role here");

  const child = page.getByRole("textbox", { name: "Add a subcategory", exact: true });
  await child.fill("Assays");
  // Enter submits nothing until the page has enabled the form's button.
  await expect(page.locator(".new-category button")).toBeEnabled();
  await child.press("Enter");
  await expect(page.getByRole("alert")).toHaveText("There is already a category named “Assays” here.");
  await expect(child).toHaveValue("Assays");
  // A name already taken is corrected and sent again without a reload.
  await expect(page.getByRole("button", { name: "Reload categories", exact: true })).toHaveCount(0);
  await child.fill("Genomics");
  await expect(page.locator(".new-category button")).toBeEnabled();
  await child.press("Enter");
  await expect(page.getByRole("alert")).toHaveCount(0);
  await expect(child).toHaveValue("");
  await expect(child).toBeFocused();
  expect(writes(api).at(-1).body).toEqual({
    "schema:name": "Genomics",
    "schema:description": "",
    parentCategoryId: "biology",
  });

  // The new category is in the tree at once, though its parent stays selected.
  await expect(item(page, "Genomics")).toBeVisible();
  await expect(item(page, "Life sciences")).toHaveAttribute("aria-selected", "true");

  // A category that still holds others is refused without a question, and the page stays usable.
  const sent = writes(api).length;
  await page.getByRole("button", { name: "Delete category", exact: true }).click();
  const refused = page.getByRole("alert");
  await expect(refused).toHaveText("“Life sciences” has 2 subcategories. Delete the subcategories first.");
  await expect(page.locator("dialog.confirmation-dialog")).toHaveCount(0);
  await expect(page.locator(".toast")).toHaveCount(0);
  expect(writes(api)).toHaveLength(sent);
  const introduction = await page.locator("main > header").boundingBox();
  const message = await refused.boundingBox();
  expect(message.y - (introduction.y + introduction.height), "the message stands apart from the introduction").toBeGreaterThanOrEqual(8);
  await expect(page.getByRole("button", { name: "Reload categories", exact: true })).toHaveCount(0);

  await item(page, "Genomics").click();
  await page.getByRole("button", { name: "Delete category", exact: true }).click();
  const confirm = page.locator("dialog.confirmation-dialog");
  await expect(confirm).toContainText("Delete category “Genomics”?");
  await confirm.getByRole("button", { name: "Yes", exact: true }).click();
  await expect(item(page, "Genomics")).toHaveCount(0);
  await expect(page.getByRole("heading", { level: 2, name: "Life sciences", exact: true })).toBeVisible();
  expect(writes(api).at(-1)).toMatchObject({ method: "DELETE", path: "/api/resource/categories/genomics" });
  // Enter again must not ask to delete the category above.
  await expect(item(page, "Life sciences")).toBeFocused();
  await expect(page).toHaveURL(/categoryId=biology$/);
});

test("a refusal is scrolled to when the person is further down the page", async ({ page, api }) => {
  await page.setViewportSize({ width: 1024, height: 480 });
  await open(page, "Biology");
  const remove = page.getByRole("button", { name: "Delete category", exact: true });
  await page.evaluate(() => window.scrollTo(0, 260));
  await expect(page.locator("main > header")).not.toBeInViewport();
  await remove.click();
  await expect(page.getByRole("alert")).toContainText("Delete the subcategory first.");
  await expect(page.getByRole("alert")).toBeInViewport({ ratio: 0.9 });
  await expect(remove).toBeFocused();
  expect(writes(api)).toEqual([]);
});

test("the roles a category inherits are shown with the category they come from", async ({ page, api }) => {
  const everyone = { "@id": "everyone", "schema:name": "Everyone", specialGroup: "everybody" };
  const owner = { "@id": "owner", firstName: "Owner" };
  api.everyone = true;
  api.categoryRoles = {
    biology: { owner, userPermissions: [], groupPermissions: [{ group: everyone, role: "classifier" }] },
    assays: { owner, userPermissions: [], groupPermissions: [] },
  };
  await open(page, "Biology");
  const roles = page.getByRole("table");
  await expect(roles.locator(".inherited")).toHaveCount(0);
  await item(page, "Biology").press("ArrowRight");
  await item(page, "Assays").click();
  const inherited = roles.locator(".inherited");
  await expect(inherited).toHaveCount(1);
  await expect(inherited.locator(".principal-name")).toHaveText("Everyone");
  await expect(inherited.locator(".inherited-from")).toHaveText("From Biology");
  await expect(inherited.locator(".role-cell")).toHaveText("Classifier");
  await expect(inherited.locator("button, select, input")).toHaveCount(0);
  expect(writes(api)).toEqual([]);
});

test("the page shows every role without a scrolling list, at any width", async ({ page, api }) => {
  const person = (n) => ({ user: { "@id": `person-${n}`, firstName: `Person ${n}` }, role: "classifier" });
  api.categoryRoles = {
    biology: { owner: { "@id": "owner", firstName: "Owner" }, userPermissions: [1, 2, 3, 4, 5, 6, 7, 8].map(person), groupPermissions: [] },
  };
  await open(page, "Biology");
  for (const width of [1440, 390]) {
    await page.setViewportSize({ width, height: 844 });
    const { shown, held } = await page.getByRole("table").evaluate((e) => ({ shown: e.clientHeight, held: e.scrollHeight }));
    expect(shown, `the list at ${width}px`).toBe(held);
  }
});

test("a manager opens a category to Everyone, who may only be a Classifier", async ({ page, api, browserName }) => {
  api.everyone = true;
  await open(page, "Biology");
  const roles = page.getByRole("table");
  await expect(roles.getByRole("row")).toHaveCount(4);
  await expect(roles.locator(".owner-role")).toHaveText("Category owner");
  const tableBox = await roles.boundingBox();
  const helpBox = await page.locator("cedar-category-access .role-help").boundingBox();
  expect(helpBox.y).toBeGreaterThanOrEqual(tableBox.y + tableBox.height);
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

test("someone without a role on a category sees clear guidance and static details", async ({ page, api }) => {
  await open(page, "Archive");
  await expect(page.locator(".access-banner")).toContainText("You cannot attach this category to artifacts");
  await expect(page.locator(".access-banner")).toContainText(
    "Contact the category owner if you want permission to attach this category to artifacts.",
  );
  await expect(page.getByRole("textbox", { name: "Name", exact: true })).toHaveCount(0);
  await expect(page.locator(".readonly-details")).toContainText("No description provided.");
  for (const name of ["Save", "Add", "Delete category", "New root"])
    await expect(page.getByRole("button", { name, exact: true })).toHaveCount(0);
  await expect(page.getByRole("textbox", { name: "Add a subcategory", exact: true })).toHaveCount(0);
  await expect(page.getByRole("table").getByRole("combobox")).toHaveCount(0);
  await expect(page.getByRole("table").locator(".owner-role")).toHaveText("Category owner");
  await expect(page.getByRole("table").locator(".readonly-role-text")).toHaveText(["Editor", "Classifier"]);
  expect(writes(api)).toEqual([]);
});

test("an administrator can create a new top-level root category", async ({ page, api }) => {
  api.categoryTree = {
    "@id": "categories",
    resourceType: "category",
    "schema:name": "CEDAR",
    currentUserPermissions: { owner: true, capabilities: ["readCategory", "createChildCategory"] },
    children: [
      {
        "@id": "biology",
        resourceType: "category",
        "schema:name": "Biology",
        currentUserPermissions: { owner: false, capabilities: ["readCategory", "attachCategory", "detachCategory", "updateCategory", "createChildCategory", "deleteCategory", "manageGrants", "transferOwnership"] },
        children: [],
      },
    ],
  };
  await open(page);
  const newRoot = page.getByRole("button", { name: "New root", exact: true });
  await newRoot.click();
  await page.getByRole("button", { name: "Cancel", exact: true }).click();
  await expect(newRoot).toBeFocused();
  await newRoot.click();
  // The labels are drawn, so each field can still be told apart once it is filled.
  for (const [label, value] of [["Name", "CDE"], ["Description", "Common Data Elements"]]) {
    await page.locator(".new-root-form").getByRole("textbox", { name: label, exact: true }).fill(value);
    await expect(page.locator(".new-root-form label", { hasText: label })).toBeVisible();
  }
  await page.getByRole("button", { name: "Create", exact: true }).click();
  await expect(tree(page).getByRole("treeitem", { name: /^CDE\b/ })).toBeFocused();
  await expect(page.getByRole("heading", { level: 2, name: "CDE", exact: true })).toBeVisible();
  await expect(page.locator(".access-banner")).toContainText("You can attach this category through the REST API");
  expect(writes(api).at(-1)).toMatchObject({
    method: "POST",
    path: "/api/resource/categories",
    body: {
      "schema:name": "CDE",
      "schema:description": "Common Data Elements",
      parentCategoryId: "categories",
    },
  });
});

const details = (page) => page.getByRole("textbox", { name: "Description", exact: true });
const question = (page) => page.locator("dialog.confirmation-dialog");
/** Biology with many categories beneath it. */
const longTree = (count) => {
  const rights = categoryTree.children[0].currentUserPermissions;
  const all = structuredClone(categoryTree);
  all.children[0].children = Array.from({ length: count }, (_, i) => ({
    "@id": `panel-${i + 1}`, resourceType: "category", "schema:name": `Panel ${i + 1}`, currentUserPermissions: rights, children: [],
  }));
  return all;
};

test("a save without an answer lets the person leave the page after ten seconds, once they say so", async ({ page, api }) => {
  await page.clock.install();
  await open(page, "Biology");
  await page.route("**/api/resource/categories/biology", (route) =>
    route.request().method() === "GET" ? route.fallback() : undefined,
  );
  await details(page).fill("Half an hour of work");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  const back = page.getByRole("button", { name: "Back to Workspace" });
  await back.click();
  await page.clock.runFor(9_000);
  await expect(question(page)).toHaveCount(0);
  await page.clock.runFor(1_500);
  await expect(question(page)).toContainText("A change is still being saved. Leave this page and check it later?");
  await question(page).getByRole("button", { name: "Yes", exact: true }).click();
  await expect(page).toHaveURL(/\/dashboard/);
});

test("what was typed is lost only after a question", async ({ page, api }) => {
  await open(page, "Biology");
  await details(page).fill("Half an hour of work");
  await item(page, "Archive").click();
  await expect(question(page)).toContainText("Discard unsaved changes?");
  await question(page).getByRole("button", { name: "Cancel", exact: true }).click();
  await expect(details(page)).toHaveValue("Half an hour of work");
  await expect(item(page, "Biology")).toHaveAttribute("aria-selected", "true");
  await expect(page).toHaveURL(/categoryId=biology$/);

  await page.getByRole("button", { name: "Back to Workspace", exact: true }).click();
  await question(page).getByRole("button", { name: "Cancel", exact: true }).click();
  await expect(details(page)).toHaveValue("Half an hour of work");

  // The browser asks for itself when the page is loaded again.
  const asked = page.waitForEvent("dialog").then(async (dialog) => {
    await dialog.dismiss();
    return dialog.type();
  });
  await page.evaluate(() => setTimeout(() => location.reload(), 0));
  expect(await asked).toBe("beforeunload");
  await expect(details(page)).toHaveValue("Half an hour of work");

  await item(page, "Archive").click();
  await question(page).getByRole("button", { name: "Yes", exact: true }).click();
  await expect(page.getByRole("heading", { level: 2, name: "Archive", exact: true })).toBeVisible();
  // Nothing typed, nothing asked.
  await item(page, "Biology").click();
  await expect(details(page)).toHaveValue("");
  await page.getByRole("button", { name: "Back to Workspace", exact: true }).click();
  await expect(page).toHaveURL(/\/dashboard/);
  expect(writes(api)).toEqual([]);
});

test("the address keeps the selected category through a refresh and Back", async ({ page, api }) => {
  await open(page, "Biology");
  await item(page, "Biology").press("ArrowRight");
  await item(page, "Assays").click();
  await expect(page).toHaveURL(/\/categories\?categoryId=assays$/);
  await page.reload();
  await expect(page.getByRole("heading", { level: 2, name: "Assays", exact: true })).toBeVisible();
  await expect(item(page, "Assays")).toHaveAttribute("aria-selected", "true");
  await page.goBack();
  await expect(page.getByRole("heading", { level: 2, name: "Biology", exact: true })).toBeVisible();
  await page.goto("/categories?categoryId=gone");
  await expect(page.getByText("This category was not found. It may have been deleted.")).toBeVisible();
  await expect(page.getByRole("alert")).toHaveCount(0);
  await item(page, "Archive").click();
  await expect(page.getByRole("heading", { level: 2, name: "Archive", exact: true })).toBeVisible();
});

test("a category found by a search can be opened to show what it holds", async ({ page, api }) => {
  await open(page);
  await page.getByRole("textbox", { name: "Find a category", exact: true }).fill("BIÓLOGY");
  await expect(tree(page).getByRole("treeitem")).toHaveText(["Biology"]);
  await item(page, "Biology").locator(".toggle").click();
  await expect(tree(page).getByRole("treeitem")).toHaveText(["Biology", "Assays"]);
  await item(page, "Biology").locator(".toggle").click();
  await expect(tree(page).getByRole("treeitem")).toHaveText(["Biology"]);
});

test("the category picked shows its details, on a phone and far down a long tree", async ({ page, api }) => {
  api.categoryTree = longTree(120);
  await open(page);
  await item(page, "Biology").locator(".toggle").click();
  const far = item(page, "Panel 95");
  await far.scrollIntoViewIfNeeded();
  await far.click();
  await expect(page.getByRole("heading", { level: 2, name: "Panel 95", exact: true })).toBeInViewport();
  await expect(far).toBeInViewport();

  await page.setViewportSize({ width: 390, height: 844 });
  await item(page, "Panel 3").click();
  await expect(page.getByRole("heading", { level: 2, name: "Panel 3", exact: true })).toBeInViewport();
});

test("a notice covers no control", async ({ page, api }) => {
  for (const [width, height] of [[1440, 900], [390, 844]]) {
    await page.setViewportSize({ width, height });
    await open(page, "Biology");
    await details(page).fill(`Seen at ${width}`);
    await page.getByRole("button", { name: "Save", exact: true }).click();
    const toast = page.locator(".toast");
    await expect(toast).toBeVisible();
    const covered = await toast.evaluate((notice) => {
      const own = notice.getBoundingClientRect();
      return [...document.querySelectorAll("a[href], button, input, select, textarea, [role=treeitem]")]
        .filter((control) => {
          const box = control.getBoundingClientRect();
          return !notice.contains(control) && control.checkVisibility() && box.left < own.right && box.right > own.left && box.top < own.bottom && box.bottom > own.top;
        })
        .map((control) => control.outerHTML.slice(0, 80));
    });
    expect(covered, `covered at ${width}px`).toEqual([]);
  }
});

test("the people search opens within the window, and says who already has a role", async ({ page, api }) => {
  api.everyone = true;
  await page.setViewportSize({ width: 1440, height: 900 });
  await open(page, "Biology");
  const person = page.getByRole("combobox", { name: "User or group", exact: true });
  await person.fill("e");
  await expect(page.getByRole("listbox")).toBeInViewport({ ratio: 1 });
  const add = page.locator("cedar-category-access").getByRole("button", { name: "Add", exact: true });
  const beside = async () => (await add.boundingBox()).y - (await person.boundingBox()).y;
  const before = await beside();
  await person.fill("Research team");
  await expect(page.locator("cedar-group-picker p")).toHaveText("Research team already has a role here.");
  expect(await beside()).toBe(before);
});

test("the next name typed while a role is saved keeps every letter, and the role shows at once", async ({ page, api }) => {
  api.everyone = true;
  let release;
  let saved = new Promise((resolve) => { release = resolve; });
  await page.route("**/categories/biology/permissions", async (route) => {
    if (route.request().method() === "PUT") await saved;
    return route.fallback();
  });
  await open(page, "Biology");
  const access = page.locator("cedar-category-access");
  const box = page.getByRole("combobox", { name: "User or group", exact: true });
  const role = (name) => access.getByRole("combobox", { name: "Role for " + name, exact: true });
  await box.fill("Everyone");
  await page.getByRole("option", { name: "Everyone (Group)", exact: true }).click();
  await access.getByRole("button", { name: "Add", exact: true }).click();
  await page.keyboard.type("Ale");
  release();
  await expect(role("Everyone")).toHaveValue("classifier");
  await expect(box).toHaveValue("Ale");
  saved = new Promise((resolve) => { release = resolve; });
  await role("Sam Curator").selectOption("manager");
  await expect(role("Sam Curator")).toBeDisabled();
  await expect(role("Sam Curator")).toHaveValue("manager");
  release();
  await expect(role("Sam Curator")).toBeEnabled();
  await expect(role("Sam Curator")).toHaveValue("manager");
});

test("a description grows with its text, and readers see its lines", async ({ page, api }) => {
  const lines = ["One", "Two", "Three", "Four", "Five"];
  api.categoryTree = structuredClone(categoryTree);
  api.categoryTree.children[1]["schema:description"] = lines.join("\n");
  await open(page, "Biology");
  await details(page).fill(lines.join("\n"));
  const { shown, held } = await details(page).evaluate((e) => ({ shown: e.clientHeight, held: e.scrollHeight }));
  expect(shown).toBeGreaterThanOrEqual(held);
  await details(page).fill("");
  await item(page, "Archive").click();
  const text = page.locator(".readonly-value");
  await expect(text).toHaveText("One Two Three Four Five");
  expect(await text.evaluate((e) => e.getBoundingClientRect().height / parseFloat(getComputedStyle(e).lineHeight))).toBeCloseTo(5, 0);
});

test("a name that is emptied says what is missing", async ({ page, api }) => {
  await open(page, "Biology");
  const name = page.getByRole("textbox", { name: "Name", exact: true });
  await expect(page.getByRole("alert")).toHaveCount(0);
  await name.fill("");
  await expect(page.getByRole("alert")).toHaveText("Enter a name.");
  await expect(name).toHaveAccessibleDescription("Enter a name.");
  await expect(name).toHaveAttribute("aria-invalid", "true");
  await expect(page.getByRole("button", { name: "Save", exact: true })).toBeDisabled();
  await name.fill("Life");
  await expect(page.getByRole("alert")).toHaveCount(0);
  await expect(name).not.toHaveAttribute("aria-invalid");
  expect(writes(api)).toEqual([]);
});

test("a category's owner checkbox takes a press anywhere in its cell", async ({ page, api }) => {
  const [owner, sam] = [{ "@id": "owner", firstName: "Alex", lastName: "Researcher" }, { "@id": "collaborator", firstName: "Sam", lastName: "Curator" }];
  api.categoryRoles = { biology: { owner, userPermissions: [{ user: sam, role: "manager" }], groupPermissions: [] } };
  await open(page, "Biology");
  const row = page.getByRole("table").getByRole("row").filter({ hasText: "Sam Curator" });
  const question = page.locator("dialog.confirmation-dialog");
  for (const width of [1440, 390]) {
    await page.setViewportSize({ width, height: 844 });
    await row.scrollIntoViewIfNeeded();
    const cell = await row.locator(".owner-cell").boundingBox();
    expect(Math.min(cell.width, cell.height), `the cell at ${width}px`).toBeGreaterThanOrEqual(28);
    await page.mouse.click(cell.x + 3, cell.y + 3);
    await expect(question).toContainText("Sam Curator");
    await question.getByRole("button", { name: "Cancel", exact: true }).click();
    await expect(row.getByRole("checkbox")).toBeFocused();
  }
  expect(writes(api)).toEqual([]);
});

test("a manager is asked before giving up their own role", async ({ page, api }) => {
  const [owner, me] = [{ "@id": "collaborator", firstName: "Sam", lastName: "Curator" }, { "@id": "owner", firstName: "Alex", lastName: "Researcher" }];
  api.categoryRoles = { biology: { owner, userPermissions: [{ user: me, role: "manager" }], groupPermissions: [] } };
  await open(page, "Biology");
  const role = page.getByRole("combobox", { name: "Role for Alex Researcher", exact: true });
  const question = page.locator("dialog.confirmation-dialog");
  await role.selectOption("editor");
  await expect(question).toContainText("Change your own role on “Biology” to Editor? You may not be able to change it back.");
  await question.getByRole("button", { name: "Cancel", exact: true }).click();
  await expect(role).toHaveValue("manager");
  expect(writes(api)).toEqual([]);
  await role.selectOption("editor");
  await question.getByRole("button", { name: "Yes", exact: true }).click();
  await expect(role).toHaveValue("editor");
  expect(writes(api).at(-1).body.userPermissions).toEqual([{ user: { "@id": "owner" }, role: "editor" }]);
});

test("a refusal is in the page's language", async ({ page, api }) => {
  await page.addInitScript(() => Object.defineProperty(navigator, "languages", { get: () => ["hu-HU"] }));
  await page.goto("/categories");
  await page.locator('[data-category="biology"]').click();
  await page.locator("#new-category-name").fill("Assays");
  await expect(page.locator(".new-category button")).toBeEnabled();
  await page.locator("#new-category-name").press("Enter");
  await expect(page.getByRole("alert")).toHaveText("Itt már van „Assays” nevű kategória.");
  await expect(page.getByRole("alert").locator("[lang]")).toHaveCount(0);
  expect(writes(api)).toHaveLength(1);
});

test("a manager who lost the role stops seeing its controls once the roles are read again", async ({ page, api }) => {
  await open(page, "Biology");
  const access = page.locator("cedar-category-access");
  await page.route("**/categories/biology/permissions", (route) =>
    route.request().method() === "PUT" ? route.fulfill({ status: 412, json: { message: "Changed" } }) : route.fallback(),
  );
  await access.getByRole("combobox", { name: /^Role for / }).first().selectOption("manager");
  await expect(access.getByRole("alert")).toBeVisible();
  api.categoryTree.children[0].currentUserPermissions = categoryTree.children[1].currentUserPermissions;
  await access.getByRole("button", { name: "Reload permissions", exact: true }).click();
  await expect(access.getByRole("combobox")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Save", exact: true })).toHaveCount(0);
  await expect(page.locator(".access-banner")).toContainText("You cannot attach this category");
});

test("a subcategory added the moment its parent is picked is not lost", async ({ page, api }) => {
  await open(page, "Archive");
  await page.route("**/categories/biology", async (route) => {
    await new Promise((resolve) => setTimeout(resolve, 600));
    await route.fallback();
  });
  await item(page, "Biology").click();
  await expect(page.getByRole("heading", { level: 2, name: "Biology", exact: true })).toBeVisible();
  await page.locator("#new-category-name").fill("Histology");
  await expect(page.locator(".new-category button")).toBeEnabled();
  await page.locator("#new-category-name").press("Enter");
  await expect(item(page, "Histology")).toBeVisible();
  await expect(page.locator("#new-category-name")).toHaveValue("");
});

test("slow roles say they are loading, and a category picked during a save is selected after it", async ({ page, api }) => {
  await open(page, "Biology");
  await page.route("**/categories/archive/permissions", async (route) => {
    await new Promise((resolve) => setTimeout(resolve, 900));
    await route.fallback();
  });
  await page.route("**/categories/biology", async (route) => {
    if (route.request().method() === "PATCH") await new Promise((resolve) => setTimeout(resolve, 400));
    await route.fallback();
  });
  await details(page).fill("Living things");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await item(page, "Archive").click();
  await expect(page.getByRole("heading", { level: 2, name: "Archive", exact: true })).toBeVisible();
  await expect(page.locator("cedar-category-access").getByText("Loading…").first()).toBeVisible();
  await expect(page.locator("cedar-category-access").getByRole("table")).toBeVisible();
  await expect(page.locator("cedar-category-access").getByText("Loading…")).toHaveCount(0);
  await item(page, "Biology").click();
  await expect(details(page)).toHaveValue("Living things");
});

test("someone chosen and not given a role is asked about before the category is left", async ({ page, api }) => {
  api.everyone = true;
  await open(page, "Biology");
  const box = page.getByRole("combobox", { name: "User or group", exact: true });
  await box.fill("Everyone");
  await page.getByRole("option", { name: "Everyone (Group)", exact: true }).click();
  await item(page, "Archive").click();
  await expect(question(page)).toContainText("Leave without adding Everyone as Classifier?");
  await question(page).getByRole("button", { name: "Cancel", exact: true }).click();
  await expect(box).toHaveValue("Everyone (Group)");
  await expect(item(page, "Biology")).toHaveAttribute("aria-selected", "true");
  await page.getByRole("button", { name: "Back to Workspace", exact: true }).click();
  await question(page).getByRole("button", { name: "Yes", exact: true }).click();
  await expect(page).toHaveURL(/\/dashboard/);
  expect(writes(api)).toEqual([]);
});

test("a slow role says that it is saving, and someone just added is in sight", async ({ page, api }) => {
  await page.setViewportSize({ width: 1280, height: 700 });
  const more = Array.from({ length: 7 }, (_, i) => ({ "@id": "p" + i, firstName: "Person", lastName: String(i + 1) }));
  const sam = { "@id": "collaborator", firstName: "Sam", lastName: "Curator" };
  let roles = {
    owner: { "@id": "owner", firstName: "Alex", lastName: "Researcher" },
    userPermissions: more.map((user) => ({ user, role: "classifier" })), groupPermissions: [],
  };
  let release;
  const saved = new Promise((resolve) => { release = resolve; });
  await page.route("**/categories/biology/permissions", async (route) => {
    if (route.request().method() === "PUT") {
      await saved;
      const known = [...more, sam];
      roles = { ...roles, userPermissions: route.request().postDataJSON().userPermissions
        .map(({ user, role }) => ({ user: known.find((k) => k["@id"] === user["@id"]), role })) };
    }
    return route.fulfill({ json: roles, headers: { ETag: '"roles"' } });
  });
  await open(page, "Biology");
  const access = page.locator("cedar-category-access");
  const box = page.getByRole("combobox", { name: "User or group", exact: true });
  const saving = access.locator(".saving");
  await box.fill("Curator Sam");
  await page.getByRole("option", { name: "Sam Curator", exact: true }).click();
  const top = (await box.boundingBox()).y;
  await access.getByRole("button", { name: "Add", exact: true }).click();
  await expect(saving).toHaveText("Saving…");
  expect(Math.abs((await box.boundingBox()).y - top)).toBeLessThan(1);
  release();
  await expect(saving).toHaveCount(0);
  await expect(access.locator(".access-row", { hasText: "Sam Curator" })).toBeInViewport({ ratio: 0.9 });
  await expect(box).toBeInViewport({ ratio: 1 });
});

for (const [width, height] of [[1280, 800], [390, 844]])
  test(`a long list of roles on a category is searched by name at ${width} wide`, async ({ page, api }) => {
    await page.setViewportSize({ width, height });
    const people = Array.from({ length: 12 }, (_, i) => ({ "@id": "p" + i, firstName: "Person", lastName: String(i + 1).padStart(2, "0") }));
    const roles = (count) => ({
      owner: { "@id": "owner", firstName: "Alex", lastName: "Researcher" },
      userPermissions: people.slice(0, count).map((user) => ({ user, role: "classifier" })), groupPermissions: [],
    });
    api.categoryRoles = { biology: roles(12), chemistry: roles(9) };
    await open(page, "Biology");
    const access = page.locator("cedar-category-access");
    const search = access.getByRole("textbox", { name: "Search this list", exact: true });
    const names = access.locator(".access-row:not(.access-header) .principal-name");
    await expect(names).toHaveCount(13);
    await search.fill("07");
    await expect(names).toHaveText(["Person 07"]);
    await expect(access.getByRole("status").filter({ hasText: "1 of 13" })).toHaveCount(1);
    await search.fill("nobody");
    await expect(access.locator(".no-matches")).toHaveText("No matches found.");
    expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);
  });
