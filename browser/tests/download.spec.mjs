import { readFileSync } from "node:fs";
import { test, expect, dashboard, action } from "./fixtures.mjs";

// The Download entry of the resource menu saves the stored artifact in a chosen format.
test("saves a private template in the chosen format and gives focus back to its menu", async ({ page, api }) => {
  const asked = [];
  await page.route(/\/api\/resource\/templates\/[^/]+\?format=/, (route) => {
    asked.push(new URL(route.request().url()).search);
    return route.fulfill({ contentType: "application/yaml", body: "type: template\nname: Study metadata\n" });
  });
  await dashboard(page);
  await action(page, "Download");
  const dialog = page.getByRole("dialog", { name: "Download", exact: true });
  await expect(dialog.locator(".resource-dialog-resource")).toHaveText("Study metadata");
  await expect(dialog.getByRole("group", { name: "File format" }).getByRole("button")).toHaveText([
    "YAML", "Compact YAML", "JSON Schema",
  ]);
  const [download] = await Promise.all([
    page.waitForEvent("download"),
    dialog.getByRole("button", { name: "Compact YAML", exact: true }).click(),
  ]);
  expect(download.suggestedFilename()).toBe("Study-metadata-template-compact.yaml");
  expect(readFileSync(await download.path(), "utf8")).toBe("type: template\nname: Study metadata\n");
  expect(asked).toEqual(["?format=yaml&compact=true"]);
  await expect(dialog).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Actions for Study metadata" })).toBeFocused();
});

test("states why a format is refused and leaves the others open", async ({ page, api }) => {
  await page.route(/\/api\/resource\/templates\/[^/]+\?format=/, (route) =>
    route.fulfill({ status: 406, json: { message: "This artifact has no YAML form." } }));
  await dashboard(page);
  await action(page, "Download");
  const dialog = page.getByRole("dialog", { name: "Download", exact: true });
  await dialog.getByRole("button", { name: "YAML", exact: true }).click();
  await expect(dialog.getByRole("alert")).toHaveText("This artifact has no YAML form.");
  await expect(dialog.getByRole("button", { name: "JSON Schema", exact: true })).toBeEnabled();
});
