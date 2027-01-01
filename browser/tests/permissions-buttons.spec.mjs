import { test, expect, resource } from "./fixtures.mjs";
import AxeBuilder from "@axe-core/playwright";
import { focusedControl } from "./focus.mjs";

const owner = { "@id": "owner", firstName: "Alex", lastName: "Researcher" };
const home = { ...resource, "@id": "home", resourceType: "folder", "schema:name": "My workspace" };
const reports = { ...home, "@id": "reports", "schema:name": "Reports" };
const refresh = (page) => page.getByRole("button", { name: "Refresh workspace", exact: true });
const folderButton = (page) => page.getByRole("button", { name: "Folder permissions", exact: true });
const info = (page) => page.getByRole("complementary", { name: "Resource information" });
const panelButton = (page) => info(page).getByRole("button", { name: "Permissions", exact: true });
const dialog = (page) => page.getByRole("dialog", { name: "Permissions" });

/** Serve the Reports folder, and the permissions of the folder and of the template in it. */
async function serve(page, folder = reports) {
  await page.route("**/api/resource/folders/reports/contents?**", (route) =>
    route.fulfill({ json: { resources: [resource], totalCount: 1, pathInfo: [home, folder] } }),
  );
  await page.route("**/api/resource/folders/reports", (route) => route.fulfill({ json: folder }));
  await page.route(/\/(folders\/reports|templates\/template)\/permissions$/, (route) =>
    route.fulfill({ json: { owner, userPermissions: [], groupPermissions: [] }, headers: { ETag: '"acl"' } }),
  );
}
async function open(page, query = "folderId=reports&view=list") {
  await page.goto(`/dashboard?${query}`);
  await expect(page.getByRole("link", { name: "Study metadata", exact: true })).toBeVisible();
  await expect(page.locator(".table-scroll")).toHaveAttribute("aria-busy", "false");
}

test("the open folder's permissions open from the button beside Refresh, which gets focus back", async ({ page, api }) => {
  await serve(page);
  await open(page);
  const [shield, circle] = [await folderButton(page).boundingBox(), await refresh(page).boundingBox()];
  expect(shield.y).toBe(circle.y);
  expect(shield.height).toBe(circle.height);
  expect(circle.x - shield.x - shield.width).toBeCloseTo(8, 0);
  await folderButton(page).hover();
  await expect(page.getByRole("tooltip")).toHaveText("Folder permissions");
  for (const key of ["Enter", "Space"]) {
    await folderButton(page).focus();
    await page.keyboard.press(key);
    await expect(dialog(page).locator(".resource-context")).toContainText("Reports");
    await dialog(page).getByRole("button", { name: "Done", exact: true }).click();
    await expect(dialog(page)).toHaveCount(0);
    await expect.poll(() => focusedControl(page)).toBe('button "Folder permissions"');
  }
});

test("Home, searches and sharing lists show no folder button", async ({ page, api }) => {
  await serve(page);
  for (const query of [
    "folderId=home&view=list",
    "search=study&view=list",
    "sharing=shared-with-me&view=list",
    "sharing=shared-with-everyone&view=list",
    "viewMode=view-special-folders&view=list",
  ]) {
    await open(page, query);
    await expect(refresh(page)).toBeEnabled();
    await expect(folderButton(page), query).toHaveCount(0);
  }
});

test("the selected item's permissions open from its panel, which keeps the item and a typed description", async ({ page, api }) => {
  await serve(page);
  await open(page);
  await expect(panelButton(page)).toHaveCount(0);
  await page.getByRole("row", { name: /^Template Study metadata/ }).click();
  await expect(panelButton(page)).toHaveAccessibleDescription("Study metadata");
  // The button makes its row no taller than the row above, and leaves the label and the role level.
  const rows = await info(page).locator("dl").evaluate((list) => {
    const top = (element) => element.getBoundingClientRect().top;
    const labels = [...list.querySelectorAll("dt")];
    const access = labels.findIndex((label) => label.textContent.trim() === "Your access");
    const text = (element) => {
      const range = document.createRange();
      range.selectNodeContents(element);
      return range.getBoundingClientRect().top;
    };
    return {
      height: labels[access].getBoundingClientRect().height - labels[access - 3].getBoundingClientRect().height,
      level: text(labels[access]) - text(labels[access].nextElementSibling.querySelector("span")),
      order: top(labels[access]) > top(labels[access - 1]),
    };
  });
  expect(rows).toEqual({ height: 0, level: 0, order: true });
  await panelButton(page).hover();
  await expect(page.getByRole("tooltip")).toHaveText("Permissions");
  const description = info(page).getByRole("textbox", { name: "Description", exact: true });
  await expect(description).toBeEnabled();
  await description.fill("Typed and not saved");
  await panelButton(page).click();
  await expect(dialog(page).locator(".resource-context")).toContainText("Study metadata");
  await dialog(page).getByRole("button", { name: "Done", exact: true }).click();
  await expect(dialog(page)).toHaveCount(0);
  await expect(page.locator(".table-scroll")).toHaveAttribute("aria-busy", "false");
  await expect(page.getByRole("row", { name: /^Template Study metadata/ })).toHaveAttribute("aria-selected", "true");
  await expect(info(page).getByRole("heading")).toHaveText("Study metadata");
  await expect(description).toHaveValue("Typed and not saved");
  await expect.poll(() => focusedControl(page)).toBe('button "Permissions"');
});

test("an item gone from the listing after its permissions close leaves the panel", async ({ page, api }) => {
  await serve(page);
  await open(page);
  await page.getByRole("row", { name: /^Template Study metadata/ }).click();
  await panelButton(page).click();
  await expect(dialog(page).locator(".resource-context")).toContainText("Study metadata");
  await page.route("**/api/resource/folders/reports/contents?**", (route) =>
    route.fulfill({ json: { resources: [], totalCount: 0, pathInfo: [home, reports] } }),
  );
  await dialog(page).getByRole("button", { name: "Done", exact: true }).click();
  await expect(info(page)).toContainText("Select an item to see its details");
  await expect.poll(() => focusedControl(page)).toBe('button "Refresh workspace"');
});

test("both buttons fit a phone beside a long folder name, and pass axe", async ({ page, api }) => {
  await serve(page, { ...reports, "schema:name": "Regional observations of coastal birds, 2019 to 2026" });
  for (const width of [390, 320]) {
    await page.setViewportSize({ width, height: 760 });
    await open(page);
    // Folder access loads separately from the listing. Its button narrows the breadcrumb.
    await expect(folderButton(page)).toBeVisible();
    const [trail, shield, circle] = await Promise.all(
      [page.locator(".table-toolbar .breadcrumbs"), folderButton(page), refresh(page)].map((l) => l.boundingBox()),
    );
    expect(trail.x + trail.width).toBeLessThanOrEqual(shield.x);
    expect(shield.x + shield.width).toBeLessThanOrEqual(circle.x);
    expect(circle.x + circle.width).toBeLessThanOrEqual(width);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
  }
  await page.setViewportSize({ width: 1280, height: 760 });
  await page.getByRole("row", { name: /^Template Study metadata/ }).click();
  await expect(panelButton(page)).toBeVisible();
  const { violations } = await new AxeBuilder({ page }).include(".table-toolbar").include(".information").analyze();
  expect(violations).toEqual([]);
});
