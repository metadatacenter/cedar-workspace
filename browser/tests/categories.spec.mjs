import { comparePixels } from "./browser-tags.mjs";
import { test, expect, dashboard } from "./fixtures.mjs";

const panel = (page) => page.getByRole("complementary", { name: "Resource information" });
async function open(page) {
  await dashboard(page);
  await page.locator("tbody tr").first().press("Enter");
  const info = panel(page);
  await expect(info.getByRole("textbox", { name: "Description", exact: true })).toBeVisible();
  return info;
}
const list = (info) => info.getByRole("list", { name: "Categories", exact: true });

test("Details ends with the artifact's categories, and offers no change to them", async ({ page, api, browserName }) => {
  api.categories = ["assays", "archive"];
  const info = await open(page);
  await expect(info.getByRole("tab")).toHaveText(["Details", "Version"]);
  // The person manages Biology and Assays, and still changes nothing from here.
  const last = info.locator(".info-section").last();
  await expect(last.locator(".description-heading")).toHaveText("Categories");
  await expect(list(last).getByRole("listitem")).toHaveText(["Archive", "Biology / Assays"]);
  await expect(last.locator("a, button, input")).toHaveCount(0);
  expect(api.requests.filter((r) => /categories/.test(r.path))).toEqual([]);
  await info.getByRole("tab", { name: "Version", exact: true }).click();
  await expect(list(info)).toHaveCount(0);
  await info.getByRole("tab", { name: "Details", exact: true }).click();
  if (comparePixels() && browserName === "chromium") {
    await page.mouse.move(0, 0);
    await expect(info).toHaveScreenshot("information-categories.png");
  }
});

test("someone who may not edit the artifact sees its categories", async ({ page, api }) => {
  api.readonly = true;
  api.categories = ["biology"];
  await dashboard(page);
  await page.locator("tbody tr").first().press("Enter");
  await expect(list(panel(page)).getByRole("listitem")).toHaveText(["Biology"]);
});

test("an artifact without categories says nothing of them", async ({ page, api }) => {
  api.categories = [];
  const info = await open(page);
  await expect(info.locator(".info-section").last().locator("cedar-description-editor")).toHaveCount(1);
  await expect(info).not.toContainText("Categories");
});

test("a long category path wraps inside the panel", async ({ page, api }) => {
  const right = { owner: false, capabilities: ["readCategory"] };
  const node = (id, name, children = []) => ({ "@id": id, resourceType: "category", "schema:name": name, currentUserPermissions: right, children });
  api.categoryTree = node("categories", "CEDAR", [
    node("long", "Cancer Data Standards Registry and Repository", [node("longer", "Unbroken" + "Classification".repeat(8))]),
  ]);
  api.categories = ["longer"];
  const info = await open(page);
  await expect(list(info).getByRole("listitem")).toHaveCount(1);
  expect(await info.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(0);
});

// An address saved while the panel had a Categories tab.
test("an address naming the former Categories tab opens Details", async ({ page, api }) => {
  api.categories = ["biology"];
  await page.goto("/dashboard?selected=template&tab=categories");
  const info = panel(page);
  await expect(info.getByRole("tab", { name: "Details", exact: true })).toHaveAttribute("aria-selected", "true");
  await expect(list(info).getByRole("listitem")).toHaveText(["Biology"]);
});
