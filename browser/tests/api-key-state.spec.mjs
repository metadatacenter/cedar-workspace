import { test, expect } from "./fixtures.mjs";
const key = (id) => ({ id, key: `fixture-value-${id}`, enabled: true, description: id });
const profile = { "@id": "owner", homeFolderId: "home", firstName: "Alex", apiKeys: [key("analysis"), key("notebook")] };
for (const action of ["create", "regenerate", "delete"]) {
  const failures = action === "delete" ? [503] : [503, "invalid", "unchanged"];
  for (const failure of failures) {
    test(`${action} ${failure} keeps the key list and requires reload`, async ({ page, api }) => {
      let writes = 0;
      await page.route("**/api/user/users/owner", route => route.fulfill({ json: profile }));
      await page.route("**/api/user/users/owner/api-keys**", route => {
        writes++;
        return route.fulfill(failure === 503 ? { status: 503, json: { message: "Response unavailable" } } : { json: { apiKeys: failure === "invalid" ? null : profile.apiKeys } });
      });
      await page.goto("/profile");
      const article = page.getByRole("article", { name: "analysis", exact: true });
      if (action === "create") await page.getByRole("button", { name: "New key", exact: true }).click();
      else {
        await article.getByRole("button", { name: action === "delete" ? "Delete" : "Regenerate", exact: true }).click();
        await page.locator("dialog.confirmation-dialog").getByRole("button", { name: "Yes", exact: true }).click();
      }
      await expect(page.getByRole("alert")).toBeVisible();
      await expect(article).toBeVisible();
      await expect(article.getByRole("button", { name: "Regenerate", exact: true })).toBeDisabled();
      await page.getByRole("button", { name: "Reload profile", exact: true }).click();
      await expect(article.getByRole("button", { name: "Regenerate", exact: true })).toBeEnabled();
      await expect(page.getByRole("alert")).toHaveCount(0);
      expect(writes).toBe(1);
    });
  }
}

// Deleting a key removes the row whose Delete button had focus.
test("deleting a key with the keyboard moves focus to the first control of the API keys", async ({ page, api }) => {
  let keys = profile.apiKeys;
  await page.route("**/api/user/users/owner", route => route.fulfill({ json: { ...profile, apiKeys: keys } }));
  await page.route("**/api/user/users/owner/api-keys**", route => {
    keys = keys.filter(k => k.id !== "analysis");
    return route.fulfill({ status: 204 });
  });
  await page.goto("/profile");
  const article = page.getByRole("article", { name: "analysis", exact: true });
  await article.getByRole("button", { name: "Delete", exact: true }).focus();
  await page.keyboard.press("Enter");
  const confirmation = page.locator("dialog.confirmation-dialog");
  await expect(confirmation.getByRole("button", { name: "Cancel", exact: true })).toBeFocused();
  await confirmation.getByRole("button", { name: "Yes", exact: true }).focus();
  await page.keyboard.press("Enter");
  await expect(article).toHaveCount(0);
  await expect(page.getByRole("textbox", { name: "New key description (optional)", exact: true })).toBeFocused();
});
