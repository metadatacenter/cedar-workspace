import { test, expect, dashboard } from "./fixtures.mjs";

// A sign-out that succeeds leaves the page, so this one fails and the tab's storage stays open to
// inspection. The tab keeps its retained work, which only the account that made it can take up when
// it signs in again, and a sign-out leaves it as it was whether the sign-out succeeds or fails.
test("signing out keeps the drafts and dialog actions the tab kept", async ({ page, api }) => {
  await page.route("**/scripts/handlers/KeycloakUserHandler.js", (route) =>
    route.fulfill({
      contentType: "text/javascript",
      body: "KeycloakUserHandler.prototype.doLogout = () => Promise.reject(new Error('Sign-out unavailable'));",
    }),
  );
  await dashboard(page);
  await page.evaluate(() => {
    sessionStorage.setItem('cedar.metadata.draft:["draft"]', "{}");
    sessionStorage.setItem('cedar.action.journal:["action"]', "{}");
    sessionStorage.setItem("unrelated", "kept");
  });
  await page.locator('summary[aria-label="User menu"]').click();
  await page.getByRole("link", { name: "Logout", exact: true }).click();
  await expect(page.getByRole("alert")).toHaveText("Sign-out unavailable");
  expect(
    await page.evaluate(() =>
      Object.keys(sessionStorage).filter((key) => key.startsWith("cedar.") || key === "unrelated").sort(),
    ),
  ).toEqual(['cedar.action.journal:["action"]', 'cedar.metadata.draft:["draft"]', "unrelated"]);
});

// The browser can keep a page it leaves and show it again on Back. Playwright's browsers keep no such
// page, so the test announces a restore itself. The sign-out here succeeds without leaving the page.
test("a page the browser restores after sign-out loads afresh", async ({ page, api }) => {
  await page.route("**/scripts/handlers/KeycloakUserHandler.js", (route) =>
    route.fulfill({
      contentType: "text/javascript",
      body: "KeycloakUserHandler.prototype.doLogout = () => Promise.resolve();",
    }),
  );
  const restore = () =>
    page.evaluate(() => {
      window.__restored = true;
      dispatchEvent(new PageTransitionEvent("pageshow", { persisted: true }));
    });
  await dashboard(page);
  await restore();
  expect(await page.evaluate(() => window.__restored)).toBe(true);
  await page.locator('summary[aria-label="User menu"]').click();
  await page.getByRole("link", { name: "Logout", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Logout" })).toBeVisible();
  await Promise.all([page.waitForEvent("load"), restore()]);
  expect(await page.evaluate(() => window.__restored)).toBeUndefined();
});
