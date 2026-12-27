import { test, expect, resource } from "./fixtures.mjs";

const folder = (id, name, activeUserCanRead) => ({
  ...resource, "@id": id, resourceType: "folder", "schema:name": name, activeUserCanRead,
});
const closed = [folder("root", "/", false), folder("users", "Users", false)];
const info = (page) => page.getByRole("complementary", { name: "Resource information" });
const location = (page) => info(page).locator("dt", { hasText: "Location" }).locator("+ dd");
async function open(page, above, item = resource) {
  const pathInfo = above;
  await page.route("**/api/resource/folders/home/contents?**", (route) =>
    route.fulfill({ json: { resources: [{ ...item, pathInfo }], totalCount: 1, pathInfo: [...closed, folder("home", "My workspace", true)] } }),
  );
  await page.route("**/templates/template/report", (route) => route.fulfill({ json: { ...item, pathInfo: [...pathInfo, item] } }));
  await page.goto("/dashboard?view=list");
  await page.getByRole("row", { name: /^Template Study metadata/ }).click();
  await expect(info(page).getByRole("heading")).toHaveText("Study metadata");
}

test("a path links only the folders the person can open, above the listing and in the panel", async ({ page, api }) => {
  await open(page, [...closed, folder("home", "My workspace", true)]);
  const trail = page.locator(".table-toolbar .breadcrumbs");
  for (const path of [trail, location(page)]) {
    await expect(path).toContainText("All/Users/My workspace");
    await expect(path.getByRole("link", { name: "My workspace", exact: true })).toHaveCount(1);
    await expect(path.getByRole("link", { name: /^(All|Users)$/ })).toHaveCount(0);
  }
  await expect(info(page).getByRole("link", { name: "Open location", exact: true })).toHaveCount(1);
  // The folders that are no links look as they did among the links, on one line with them.
  const look = (selector) => trail.locator(selector).first().evaluate((element) => {
    const { color, fontSize, fontWeight } = getComputedStyle(element);
    return { color, fontSize, fontWeight };
  });
  expect(await look(".closed-folder")).toEqual(await look(".breadcrumb-separator"));
  const tops = await trail.locator(".closed-folder, a").evaluateAll((all) => all.map((element) => {
    const range = document.createRange();
    range.selectNodeContents(element);
    return Math.round(range.getBoundingClientRect().top);
  }));
  expect(new Set(tops).size).toBe(1);
});

test("an item in a folder the person cannot open says where it is, and leads nowhere closed", async ({ page, api }) => {
  await open(page, [...closed, folder("theirs", "Someone else", false)]);
  await expect(location(page)).toContainText("All/Users/Someone else");
  await expect(location(page).getByRole("link")).toHaveCount(0);
  await expect(location(page).getByRole("button", { name: "Copy location", exact: true })).toBeVisible();
});
