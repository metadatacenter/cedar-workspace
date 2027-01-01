import { comparePixels } from "./browser-tags.mjs";
import { test, expect, dashboard } from "./fixtures.mjs";
import AxeBuilder from "@axe-core/playwright";

/**
 * A filter's chip, wherever its name stands. An inactive chip is named by its filter; an active one
 * by the choice it shows and then the filter.
 */
const chip = (page, filter) =>
  page
    .locator("cedar-filter-chip")
    .nth(["type", "date"].indexOf(filter))
    .getByRole("button")
    .first();

test("Type applies multiple selections, cancels drafts, clears independently and restores from URL", async ({
  page,
  api,
}) => {
  const errors = [];
  page.on("console", (message) => {
    if (message.type() === "error") errors.push(message.text());
  });
  page.on("pageerror", (error) => errors.push(error.message));
  await dashboard(page);
  const type = chip(page, "type");
  await expect(type).toHaveAccessibleName("Type");
  await type.click();
  const popup = page.getByRole("dialog", { name: "Filter by type" });
  await expect(popup.getByRole("checkbox")).toHaveCount(6);
  for (const [index, name] of [
    "Folder",
    "Template",
    "Element",
    "Field",
    "Instance",
    "Value constraint",
  ].entries()) {
    await expect(popup.getByRole("checkbox").nth(index)).toHaveAccessibleName(
      name,
    );
  }
  await popup.getByLabel("Folder", { exact: true }).check();
  await popup.getByLabel("Template", { exact: true }).focus();
  await page.keyboard.press("Space");
  await popup.getByRole("button", { name: "Apply", exact: true }).click();
  await expect(page).toHaveURL(/resource_types=folder(?:%2C|,)template/);
  await expect(type).toHaveText("Folder, Template");
  await expect(type).toHaveAccessibleName("Folder, Template (type filter)");
  await expect(
    page.getByRole("button", {
      name: "Folder, Template (type filter)",
      exact: true,
    }),
  ).toHaveAttribute("aria-expanded", "false");
  await type.click();
  await popup.getByLabel("Field", { exact: true }).check();
  await popup.getByRole("button", { name: "Cancel", exact: true }).click();
  await expect(type).toBeFocused();
  await expect(type).toHaveText("Folder, Template");
  await page.reload();
  await expect(type).toHaveText("Folder, Template");
  await type.click();
  await expect(popup.getByLabel("Field", { exact: true })).not.toBeChecked();
  expect(
    (await new AxeBuilder({ page }).include("cedar-resource-filters").analyze())
      .violations,
  ).toEqual([]);
  await page.keyboard.press("Escape");
  await expect(type).toBeFocused();
  await page.getByRole("button", { name: "Clear type filter" }).click();
  await expect(page).not.toHaveURL(/resource_types/);
  await expect(type).toHaveText("Type");
  await expect(type).toHaveAccessibleName("Type");
  expect(errors).toEqual([]);
});

test("an active chip's name begins with its choice in Hungarian too", async ({
  page,
  api,
}) => {
  await page.addInitScript(() =>
    Object.defineProperty(navigator, "languages", { get: () => ["hu-HU"] }),
  );
  await page.goto("/dashboard?resource_types=folder,template");
  await expect(chip(page, "type")).toHaveText("Mappa, Sablon");
  await expect(chip(page, "type")).toHaveAccessibleName(
    "Mappa, Sablon (szűrő: típus)",
  );
  await expect(chip(page, "date")).toHaveAccessibleName("Módosítva");
});

test("date presets and inclusive custom ranges are sent to the listing API, including after reload", async ({
  page,
  api,
}) => {
  await dashboard(page);
  const requests = [];
  page.on("request", (r) => {
    if (r.url().includes("/contents?")) requests.push(new URL(r.url()));
  });
  const date = chip(page, "date");
  await expect(date).toHaveAccessibleName("Last modified");
  await date.click();
  const popup = page.getByRole("dialog", { name: "Filter by last modified" });
  await popup.getByRole("button", { name: "Last 7 days", exact: true }).click();
  await expect(popup.getByLabel("After", { exact: true })).toHaveValue(
    "2025-12-28",
  );
  await expect(popup.getByLabel("Before", { exact: true })).toHaveValue(
    "2026-01-03",
  );
  await popup.getByRole("button", { name: "Apply", exact: true }).click();
  await expect(date).toHaveText(/Last 7 days/);
  await expect(date).toHaveAccessibleName("Last 7 days (last modified filter)");
  await expect
    .poll(() => requests.at(-1)?.searchParams.get("modified_before"))
    .toBe("2026-01-04T00:00:00.000Z");
  await date.click();
  await popup.getByLabel("After", { exact: true }).fill("2026-01-10");
  await expect(popup.getByRole("alert")).toHaveText(
    "Before must be on or after After.",
  );
  await expect(
    popup.getByRole("button", { name: "Apply", exact: true }),
  ).toBeDisabled();
  await popup.getByLabel("Before", { exact: true }).fill("2026-01-10");
  expect(
    (await new AxeBuilder({ page }).include("cedar-resource-filters").analyze())
      .violations,
  ).toEqual([]);
  await popup.getByRole("button", { name: "Apply", exact: true }).click();
  await expect
    .poll(() => requests.at(-1)?.searchParams.get("modified_after"))
    .toBe("2026-01-10T00:00:00.000Z");
  await expect
    .poll(() => requests.at(-1)?.searchParams.get("modified_before"))
    .toBe("2026-01-11T00:00:00.000Z");
  await page.reload();
  await expect(date).toHaveText(/10 Jan 2026/);
  await expect(date).toHaveAccessibleName(
    "10 Jan 2026 – 10 Jan 2026 (last modified filter)",
  );
  await page
    .getByRole("button", { name: "Clear filters", exact: true })
    .click();
  await expect
    .poll(() => requests.at(-1)?.searchParams.has("modified_after"))
    .toBe(false);
});

for (const width of [1440, 375]) {
  test(`filter popovers at ${width}`, async ({ page, api }) => {
    await page.setViewportSize({ width, height: 1000 });
    await dashboard(page);
    await page
      .locator("cedar-resource-filters")
      .getByRole("button", { name: "Last modified", exact: true })
      .click();
    const popup = page.getByRole("dialog", { name: "Filter by last modified" });
    await popup
      .getByRole("button", { name: "Last 30 days", exact: true })
      .click();
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    ).toBe(true);
    await expect(
      popup.getByRole("button", { name: "Apply", exact: true }),
    ).toBeInViewport();
    if (comparePixels())
      await expect(page).toHaveScreenshot(`date-filter-${width}.png`, {
        fullPage: true,
      });
    await page.keyboard.press("Escape");
    await page.getByRole("button", { name: "Type", exact: true }).click();
    await page.getByRole("checkbox", { name: "Folder", exact: true }).check();
    await page.getByRole("checkbox", { name: "Instance", exact: true }).check();
    if (comparePixels())
      await expect(page).toHaveScreenshot(`type-filter-${width}.png`, {
        fullPage: true,
      });
    await page.getByRole("button", { name: "Apply", exact: true }).click();
    await expect(
      page.getByRole("button", {
        name: "Folder, Instance (type filter)",
        exact: true,
      }),
    ).toHaveText("Folder, Instance");
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    ).toBe(true);
  });
}

test("mobile date filter keeps actions visible while contents scroll and after resize", async ({
  page,
  api,
}) => {
  // The dates take more than the seven tenths of these windows that a popover can fill.
  await page.setViewportSize({ width: 375, height: 740 });
  await dashboard(page);
  const trigger = page
    .locator("cedar-resource-filters")
    .getByRole("button", { name: "Last modified", exact: true });
  await trigger.click();
  const popup = page.getByRole("dialog", { name: "Filter by last modified" });
  for (const height of [740, 640]) {
    await page.setViewportSize({ width: 375, height });
    await expect(
      popup.getByRole("button", { name: "Apply", exact: true }),
    ).toBeInViewport({ ratio: 1 });
    await expect
      .poll(() =>
        popup
          .locator(".date-body")
          .evaluate((el) => el.scrollHeight > el.clientHeight),
      )
      .toBe(true);
  }
  await popup
    .getByRole("button", { name: "Custom date range", exact: true })
    .click();
  await popup.getByRole("button", { name: "Cancel", exact: true }).click();
  await expect(popup).toBeHidden();
  await expect(trigger).toBeFocused();
  await expect(trigger).toHaveText("Last modified");
});

test("clicking label text or non-focusable popover content keeps filter popovers open", async ({
  page,
  api,
}) => {
  await dashboard(page);
  const type = chip(page, "type");
  await type.click();
  const typePopup = page.getByRole("dialog", { name: "Filter by type" });
  // Clicking the label's text or icon (not just the checkbox input) blurs to <main tabindex="-1">.
  await typePopup.locator("label span", { hasText: "Folder" }).click();
  await expect(typePopup).toBeVisible();
  await expect(typePopup.getByLabel("Folder", { exact: true })).toBeChecked();
  await typePopup.locator('label [data-cedar-icon="artifact-template"]').click();
  await expect(typePopup).toBeVisible();
  await expect(typePopup.getByLabel("Template", { exact: true })).toBeChecked();
  await typePopup.getByRole("button", { name: "Apply", exact: true }).click();
  await expect(page).toHaveURL(/resource_types=folder(?:%2C|,)template/);
  await expect(type).toHaveText("Folder, Template");

  const date = chip(page, "date");
  await date.click();
  const datePopup = page.getByRole("dialog", { name: "Filter by last modified" });
  await datePopup.locator(".hint").click();
  await expect(datePopup).toBeVisible();
  await datePopup.getByRole("button", { name: "Last 7 days", exact: true }).click();
  await expect(datePopup).toBeVisible();
  await datePopup.getByRole("button", { name: "Apply", exact: true }).click();
  await expect(date).toHaveText(/Last 7 days/);

  // Interacting with the sibling Version select still dismisses an open filter popover.
  await type.click();
  await expect(typePopup).toBeVisible();
  await page.getByRole("combobox", { name: "Version", exact: true }).selectOption("latest");
  await expect(typePopup).toBeHidden();
  await expect(page).toHaveURL(/version=latest/);
});
