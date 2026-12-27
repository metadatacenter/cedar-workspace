import { test, expect, dashboard } from "./fixtures.mjs";

async function open(page, route) {
  if (route === "dashboard") await dashboard(page);
  else {
    await page.goto("/groups");
    await expect(page.getByRole("tab", { name: "Manage groups", exact: true })).toBeVisible();
  }
}

// Workspace and the Groups page draw one header, so it says and offers the same on both.
for (const route of ["dashboard", "groups"])
  test(`the ${route} header names CEDAR Workspace, explains its buttons and offers Monitoring`, async ({
    page,
    api,
  }) => {
    api.monitoring = true;
    await open(page, route);
    const header = page.locator("header.topbar");
    await expect(header.locator(".brand-label")).toHaveText(/^CEDAR Workspace/);
    for (const [label, control] of [["Search", '[aria-label="Search"]'], ["User menu", 'summary[aria-label="User menu"]']]) {
      await header.locator(control).hover();
      await expect(page.getByRole("tooltip")).toHaveText(label);
      await page.keyboard.press("Escape");
      await expect(page.getByRole("tooltip")).toHaveCount(0);
    }
    const actions = header.locator('summary[aria-label="Actions menu"]');
    const monitoring = header.getByRole("link", { name: "Monitoring", exact: true });
    await actions.click();
    await expect(monitoring).toBeVisible();
    // Escape closes the menu and returns focus to the button that opened it.
    await page.keyboard.press("Escape");
    await expect(monitoring).toBeHidden();
    await expect(actions).toBeFocused();
    // So does a click outside it.
    await actions.click();
    await expect(monitoring).toBeVisible();
    const size = page.viewportSize();
    await page.mouse.click(size.width / 2, size.height - 4);
    await expect(monitoring).toBeHidden();
  });

for (const route of ["dashboard", "groups"])
  test(`the ${route} header offers no Monitoring to a person not allowed to see it`, async ({
    page,
    api,
  }) => {
    await open(page, route);
    await page.locator('header.topbar summary[aria-label="Actions menu"]').click();
    await expect(page.getByRole("link", { name: "Groups", exact: true })).toBeVisible();
    await expect(page.getByRole("link", { name: "Monitoring", exact: true })).toHaveCount(0);
  });

test("a search from the Groups page lists its results in Workspace", async ({ page, api }) => {
  await open(page, "groups");
  const search = page.getByRole("textbox", { name: "Search workspace", exact: true });
  await search.fill("  study ");
  await search.press("Enter");
  await expect(page).toHaveURL(/\/dashboard\?(.*&)?search=study(&|$)/);
  await expect(page.getByRole("textbox", { name: "Search workspace", exact: true })).toHaveValue("study");
});
