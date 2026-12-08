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
