import { test, expect, dashboard, resource } from "./fixtures.mjs";

test("Publish asks for the publication version and refuses 0.0.0 as soon as it is entered", async ({ page, api }) => {
  await page.route("**/templates/template/report", (route) =>
    route.fulfill({ json: { ...resource, "pav:version": "0.0.1" } }),
  );
  await dashboard(page);
  await page.getByRole("button", { name: "Actions for Study metadata" }).click();
  await page.locator(".resource-menu").getByRole("button", { name: "Publish", exact: true }).click();
  const dialog = page.locator("dialog[open]");
  const instruction = dialog.getByText("Please select the publication version. A published version can no longer be changed.", { exact: true });
  await expect(instruction).toBeVisible();
  const version = dialog.getByText("Version", { exact: true });
  expect((await instruction.boundingBox()).y).toBeLessThan((await version.boundingBox()).y);
  // The boxes are centered across the field, not under the start of its label.
  const field = await dialog.locator(".field").boundingBox();
  const picker = await dialog.locator("cedar-version-picker").boundingBox();
  expect(Math.abs(picker.x + picker.width / 2 - (field.x + field.width / 2))).toBeLessThan(1);
  expect(picker.x - field.x).toBeGreaterThan(0);
  const patch = dialog.getByRole("textbox", { name: "Patch", exact: true });
  await expect(patch).toHaveValue("1");
  await expect(dialog.getByRole("alert")).toHaveCount(0);
  await patch.fill("0");
  await expect(dialog.getByRole("alert")).toHaveText("Use version 0.0.1 or later.");
  await expect(patch).toHaveAttribute("aria-invalid", "true");
  await patch.fill("2");
  await expect(dialog.getByRole("alert")).toHaveCount(0);
  await patch.fill("0");
  await dialog.getByRole("button", { name: "Publish", exact: true }).click();
  await expect(dialog.getByRole("alert")).toHaveText("Use version 0.0.1 or later.");
  expect(api.requests.filter((request) => request.method !== "GET")).toEqual([]);
});

test("cancelling Publish after choosing a version closes without asking", async ({ page, api }) => {
  await dashboard(page);
  await page.getByRole("button", { name: "Actions for Study metadata" }).click();
  await page.locator(".resource-menu").getByRole("button", { name: "Publish", exact: true }).click();
  const dialog = page.locator("dialog[open]");
  await dialog.getByRole("textbox", { name: "Major", exact: true }).fill("2");
  await dialog.getByRole("button", { name: "Cancel", exact: true }).click();
  await expect(page.locator("cedar-resource-dialog dialog")).toHaveCount(0);
  await expect(page.locator(".confirmation-dialog")).toHaveCount(0);
  expect(api.requests.filter((request) => request.method !== "GET")).toEqual([]);
});

test("Create Draft asks only for a version and a destination, and checks the version as it is entered", async ({ page, api }) => {
  await page.route("**/templates/template/report", (route) =>
    route.fulfill({ json: { ...resource, "bibo:status": "bibo:published" } }),
  );
  await dashboard(page);
  await page.getByRole("button", { name: "Actions for Study metadata" }).click();
  await page.locator(".resource-menu").getByRole("button", { name: "Create Draft", exact: true }).click();
  const dialog = page.locator("dialog[open]");
  await expect(dialog.locator(".folder-scroll")).toHaveAttribute("aria-busy", "false");
  await expect(dialog.getByRole("checkbox")).toHaveCount(0);
  await expect(dialog.getByText("Keep sharing permissions")).toHaveCount(0);
  await expect(dialog.getByText("New folder name (optional)")).toHaveCount(0);
  await expect(dialog.getByRole("table", { name: "Destination folder" })).toBeVisible();
  await expect(dialog.getByRole("button", { name: "Ok", exact: true })).toHaveCount(0);
  const patch = dialog.getByRole("textbox", { name: "Patch", exact: true });
  await expect(patch).toHaveValue("1");
  await patch.fill("0");
  await expect(dialog.getByRole("alert")).toHaveText("Use a version later than 1.0.0.");
  await expect(dialog.getByRole("button", { name: "Create Draft", exact: true })).toBeVisible();
  // Cancelling after a version change closes without asking.
  await dialog.getByRole("button", { name: "Cancel", exact: true }).click();
  await expect(page.locator("cedar-resource-dialog dialog")).toHaveCount(0);
  await expect(page.locator(".confirmation-dialog")).toHaveCount(0);
  expect(api.requests.filter((request) => request.method !== "GET")).toEqual([]);
});

// A reload loses what a dialog keeps only in memory. When the browser refuses the record of an action
// whose reply is lost, the dialog says so, and it says nothing while the browser keeps the record.
for (const refused of [false, true])
  test(`Publish with a lost reply ${refused ? "warns when the browser refuses its record" : "keeps its record without a warning"}`, async ({ page, api }) => {
    await page.route("**/templates/template/report", (route) =>
      route.fulfill({ json: { ...resource, "pav:version": "0.0.1" } }),
    );
    await page.route("**/templates/template/publication", (route) => route.abort("failed"));
    if (refused)
      await page.addInitScript(() => {
        const setItem = Storage.prototype.setItem;
        Storage.prototype.setItem = function (key, value) {
          if (String(key).startsWith("cedar.action.journal:"))
            throw new DOMException("The quota has been exceeded.", "QuotaExceededError");
          return setItem.call(this, key, value);
        };
      });
    await dashboard(page);
    await page.getByRole("button", { name: "Actions for Study metadata" }).click();
    await page.locator(".resource-menu").getByRole("button", { name: "Publish", exact: true }).click();
    const dialog = page.locator("dialog[open]");
    await dialog.getByRole("button", { name: "Publish", exact: true }).click();
    await expect(dialog.getByRole("button", { name: "Retry", exact: true })).toBeVisible();
    const warning = dialog.getByText(
      "The browser could not keep a record of this action. Keep this dialog open until the action is complete.",
      { exact: true },
    );
    await expect(warning).toHaveCount(refused ? 1 : 0);
    if (refused) await expect(warning).toHaveAttribute("role", "alert");
    const kept = await page.evaluate(() =>
      Object.keys(sessionStorage).filter((key) => key.startsWith("cedar.action.journal:")).length,
    );
    expect(kept).toBe(refused ? 0 : 1);
  });
