import { test, expect } from "./fixtures.mjs";

const wording = "Find value constraints and fields that list this as an answer";
const link = (page) => page.getByRole("link", { name: wording, exact: true });
const listed = (page) => expect(page.locator(".table-scroll")).toHaveAttribute("aria-busy", "false");

test("search results lead to the value constraints and fields that list the text as an answer", async ({
  page,
  api,
}) => {
  await page.goto("/dashboard?search=Former+Smoker&sort=-name&resource_types=template&modified=year&view=list&offset=50");
  await listed(page);
  // The line sits under the heading it refers to and above the filters.
  const heading = await page.getByText("Search results for “Former Smoker”").boundingBox();
  const line = await link(page).boundingBox();
  const filters = await page.locator("cedar-resource-filters").boundingBox();
  expect(line.y).toBeGreaterThanOrEqual(heading.y + heading.height);
  expect(filters.y).toBeGreaterThanOrEqual(line.y + line.height);

  const request = page.waitForRequest((r) => new URL(r.url()).pathname.endsWith("/search"));
  await link(page).click();
  const asked = new URL((await request).url()).searchParams;
  expect(asked.get("q")).toBe('[pv]"Former Smoker"');
  expect(asked.get("offset")).toBe("0");
  await expect(page.getByText("Search results for “[pv]\"Former Smoker\"”")).toBeVisible();
  await listed(page);
  await expect(page.getByRole("textbox", { name: "Search workspace" })).toHaveValue('[pv]"Former Smoker"');
  // The sort, the date filter and the view go along. The page and the filter on type do not.
  const address = new URL(page.url()).searchParams;
  expect(Object.fromEntries(address)).toEqual({
    search: '[pv]"Former Smoker"',
    sort: "-name",
    modified: "year",
    view: "list",
  });
  // It is an answer search already, so it offers no other.
  await expect(page.locator("a.answer-search")).toHaveCount(0);

  await page.goBack();
  await expect(link(page)).toBeVisible();
  expect(new URL(page.url()).searchParams.get("resource_types")).toBe("template");
});

test("following the link saves no preference and hands focus to Refresh", async ({ page, api }) => {
  await page.goto("/dashboard?search=study&resource_types=template&sort=name");
  await listed(page);
  await link(page).focus();
  await page.keyboard.press("Enter");
  await expect(page.locator("a.answer-search")).toHaveCount(0);
  await listed(page);
  await expect(page.getByRole("button", { name: "Refresh workspace", exact: true })).toBeFocused();
  expect(api.profileWrites).toEqual([]);
});

test("the link searches within the shared items on show", async ({ page, api }) => {
  await page.goto("/dashboard?sharing=shared-with-me&search=study");
  await link(page).click();
  await expect(page).toHaveURL(/sharing=shared-with-me/);
  await expect(page.locator("a.answer-search")).toHaveCount(0);
});

for (const [what, address] of [
  ["the home folder", "/dashboard"],
  ["shared items", "/dashboard?sharing=shared-with-me"],
  ["community folders", "/dashboard?viewMode=view-special-folders"],
  ["a search by field name", "/dashboard?search=title:statistics"],
  ["a search with operators", "/dashboard?search=male+OR+female"],
  ["a search with a wildcard", "/dashboard?search=smok*"],
])
  test(`${what} shows no link to an answer search`, async ({ page, api }) => {
    await page.goto(address);
    await listed(page);
    await expect(page.locator("a.answer-search")).toHaveCount(0);
  });

test("the link is translated", async ({ page, api }) => {
  await page.addInitScript(() => Object.defineProperty(navigator, "languages", { get: () => ["hu-HU"] }));
  await page.goto("/dashboard?search=study");
  await expect(
    page.getByRole("link", {
      name: "Olyan értékkorlátok és mezők keresése, amelyek ezt válaszként sorolják fel",
      exact: true,
    }),
  ).toBeVisible();
});
