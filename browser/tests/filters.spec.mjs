import { comparePixels } from "./browser-tags.mjs";
import { categoryTree, test, expect, dashboard } from "./fixtures.mjs";
import AxeBuilder from "@axe-core/playwright";

/**
 * A filter's chip, wherever its name stands. An inactive chip is named by its filter; an active one
 * by the choice it shows and then the filter.
 */
const chip = (page, filter) =>
  page
    .locator("cedar-filter-chip")
    .nth(["type", "date", "category"].indexOf(filter))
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
  await expect(chip(page, "date")).toHaveAccessibleName("Utolsó módosítás");
  await expect(chip(page, "category")).toHaveAccessibleName("Kategória");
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
    await chip(page, "category").click();
    const categories = page.getByRole("dialog", { name: "Filter by category" });
    await categories.getByRole("treeitem", { name: "Biology", exact: true }).click();
    await page.keyboard.press("ArrowRight");
    await expect(categories.getByRole("treeitem", { name: "Assays", exact: true })).toBeVisible();
    await expect(
      categories.getByRole("button", { name: "Apply", exact: true }),
    ).toBeInViewport();
    if (comparePixels())
      await expect(page).toHaveScreenshot(`category-filter-${width}.png`, {
        fullPage: true,
      });
    await categories.getByRole("button", { name: "Apply", exact: true }).click();
    await expect(chip(page, "category")).toHaveText("Biology");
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
  await page.setViewportSize({ width: 375, height: 800 });
  await dashboard(page);
  const trigger = page
    .locator("cedar-resource-filters")
    .getByRole("button", { name: "Last modified", exact: true });
  await trigger.click();
  const popup = page.getByRole("dialog", { name: "Filter by last modified" });
  for (const height of [800, 700]) {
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

/** The addresses the listing was read from, which the page's own address does not show. */
const listings = (page) => {
  const read = [];
  page.on("request", (r) => {
    const url = new URL(r.url());
    if (/\/contents$|\/search$/.test(url.pathname)) read.push(url);
  });
  return {
    category: () => read.at(-1)?.searchParams.get("category_id") ?? null,
    path: () => read.at(-1)?.pathname,
  };
};

test("Category narrows a folder, a search and a shared view, and survives a reload", async ({ page, api }) => {
  const errors = [];
  page.on("console", (message) => {
    if (message.type() === "error") errors.push(message.text());
  });
  page.on("pageerror", (error) => errors.push(error.message));
  await dashboard(page);
  const read = listings(page);
  const category = chip(page, "category");
  await expect(category).toHaveAccessibleName("Category");
  await expect(page.getByRole("button", { name: "Clear filters", exact: true })).toBeHidden();
  await category.click();
  const popup = page.getByRole("dialog", { name: "Filter by category" });
  const row = (name) => popup.getByRole("treeitem", { name, exact: true });
  // Every category is offered, whether or not the person may add it to an artifact.
  await expect(popup.getByRole("treeitem")).toHaveText(["All categories", "Archive", "Biology"]);
  await expect(row("All categories")).toHaveAttribute("aria-selected", "true");
  await expect(popup.getByRole("textbox", { name: "Search categories" })).toBeFocused();
  // Opening a category redraws its row, which leaves the popover open.
  await row("Biology").locator(".toggle").click();
  await expect(row("Assays")).toBeVisible();
  await row("Assays").click();
  await expect(row("Assays")).toHaveAttribute("aria-selected", "true");
  expect(
    (await new AxeBuilder({ page }).include("cedar-resource-filters").analyze())
      .violations,
  ).toEqual([]);
  await popup.getByRole("button", { name: "Apply", exact: true }).click();
  await expect(popup).toBeHidden();
  await expect(category).toBeFocused();
  await expect(category).toHaveText("Biology / Assays");
  await expect(category).toHaveAccessibleName("Biology / Assays (category filter)");
  await expect(page).toHaveURL(/[?&]category=assays/);
  await expect.poll(read.category).toBe("assays");
  expect(read.path()).toMatch(/\/contents$/);

  await page.reload();
  await expect(category).toHaveText("Biology / Assays");
  expect(read.category()).toBe("assays");

  // The chosen category is shown again within its closed parent, and Cancel changes nothing.
  await category.click();
  await expect(row("Assays")).toHaveAttribute("aria-selected", "true");
  await row("Archive").click();
  await popup.getByRole("button", { name: "Cancel", exact: true }).click();
  await expect(category).toHaveText("Biology / Assays");

  const search = page.getByRole("banner").getByRole("textbox").or(page.getByRole("banner").getByRole("searchbox"));
  await search.fill("study");
  await search.press("Enter");
  await expect(page).toHaveURL(/search=study/);
  await expect.poll(read.path).toMatch(/\/search$/);
  expect(read.category()).toBe("assays");
  await page.getByRole("link", { name: "Shared with Me", exact: true }).click();
  await expect(page).toHaveURL(/sharing=shared-with-me/);
  await expect(category).toHaveText("Biology / Assays");
  expect(read.category()).toBe("assays");

  await page.getByRole("button", { name: "Clear category filter" }).click();
  await expect(page).not.toHaveURL(/category=/);
  await expect(category).toHaveText("Category");
  await expect(category).toBeFocused();
  await expect.poll(read.category).toBeNull();
  expect(errors).toEqual([]);
});

test("the keyboard finds a category by name and applies it", async ({ page, api }) => {
  await dashboard(page);
  const read = listings(page);
  await chip(page, "category").focus();
  await page.keyboard.press("Enter");
  const popup = page.getByRole("dialog", { name: "Filter by category" });
  await expect(popup.getByRole("textbox")).toBeFocused();
  await page.keyboard.type("ass");
  await expect(popup.getByRole("treeitem")).toHaveText(["All categories", "Biology", "Assays"]);
  await page.keyboard.press("Tab");
  await expect(popup.getByRole("treeitem", { name: "All categories" })).toBeFocused();
  await page.keyboard.press("End");
  await page.keyboard.press("Space");
  await expect(popup.getByRole("treeitem", { name: "Assays" })).toHaveAttribute("aria-selected", "true");
  for (const name of ["Clear all", "Cancel", "Apply"]) {
    await page.keyboard.press("Tab");
    await expect(popup.getByRole("button", { name, exact: true })).toBeFocused();
  }
  // Tab stays within the popover.
  await page.keyboard.press("Tab");
  await expect(popup.getByRole("textbox")).toBeFocused();
  await page.keyboard.press("Shift+Tab");
  await page.keyboard.press("Enter");
  await expect(chip(page, "category")).toHaveText("Biology / Assays");
  await expect.poll(read.category).toBe("assays");
  await page.keyboard.press("Enter");
  await expect(popup).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(popup).toBeHidden();
  await expect(chip(page, "category")).toBeFocused();
});

test("Category combines with the other filters, and the profile keeps only those", async ({ page, api }) => {
  await dashboard(page);
  const read = listings(page);
  await chip(page, "type").click();
  await page.getByRole("checkbox", { name: "Field", exact: true }).check();
  await page.getByRole("button", { name: "Apply", exact: true }).click();
  await chip(page, "category").click();
  const popup = page.getByRole("dialog", { name: "Filter by category" });
  await popup.getByRole("treeitem", { name: "Archive", exact: true }).click();
  await popup.getByRole("button", { name: "Apply", exact: true }).click();
  await expect(page).toHaveURL(/resource_types=field/);
  await expect(page).toHaveURL(/category=archive/);
  await expect.poll(read.category).toBe("archive");
  expect(JSON.stringify(api.profileWrites)).toContain("field");
  expect(JSON.stringify(api.profileWrites)).not.toContain("archive");
  // Clearing the choice inside the popover asks for every category again.
  await chip(page, "category").click();
  await popup.getByRole("button", { name: "Clear all", exact: true }).click();
  await expect(popup.getByRole("treeitem", { name: "All categories" })).toHaveAttribute("aria-selected", "true");
  await popup.getByRole("button", { name: "Apply", exact: true }).click();
  await expect(page).not.toHaveURL(/category=/);
  await expect(chip(page, "type")).toHaveText("Field");
});

test("a category that is gone lists nothing, says so, and can be cleared", async ({ page, api }) => {
  await page.route("**/contents?*", (route) =>
    new URL(route.request().url()).searchParams.has("category_id")
      ? route.fulfill({ json: { resources: [], totalCount: 0, pathInfo: [] } })
      : route.fallback(),
  );
  await page.goto("/dashboard?view=list&category=deleted");
  await expect(chip(page, "category")).toHaveText("Unknown category");
  await expect(page.locator("main")).toContainText("No items found.");
  await page.getByRole("button", { name: "Clear filters", exact: true }).click();
  await expect(chip(page, "category")).toHaveText("Category");
  await expect(page.getByRole("link", { name: "Study metadata", exact: true })).toBeVisible();
});

test("categories that cannot be read can be read again", async ({ page, api }) => {
  await dashboard(page);
  let refused = true;
  await page.route("**/api/resource/categories/tree", (route) =>
    refused
      ? route.fulfill({ status: 503, json: { message: "Categories are not available." } })
      : route.fulfill({ json: categoryTree }),
  );
  await chip(page, "category").click();
  const popup = page.getByRole("dialog", { name: "Filter by category" });
  await expect(popup.getByRole("alert")).toBeVisible();
  refused = false;
  await popup.getByRole("button", { name: "Retry", exact: true }).click();
  await expect(popup.getByRole("treeitem")).toHaveCount(3);
  await expect(popup.getByRole("alert")).toBeHidden();
  await expect(popup.getByRole("textbox")).toBeFocused();
});

for (const width of [1440, 375])
  test(`many long categories scroll within the popover at ${width}`, async ({ page, api }) => {
    const child = (id, name, children = []) => ({
      "@id": id, resourceType: "category", "schema:name": name, children,
      currentUserPermissions: { owner: false, capabilities: ["readCategory"] },
    });
    const long = "Longitudinal cohort studies of environmental exposure in early childhood";
    api.categoryTree = child("categories", "CEDAR", [
      child("long", long, [child("nested", `${long} and adolescence`)]),
      ...Array.from({ length: 60 }, (_, i) => child(`c${i}`, `Category ${i + 1}`)),
    ]);
    await page.setViewportSize({ width, height: 700 });
    await dashboard(page);
    await chip(page, "category").click();
    const popup = page.getByRole("dialog", { name: "Filter by category" });
    await expect(popup.getByRole("treeitem")).toHaveCount(62);
    await expect(popup.getByRole("textbox")).toBeInViewport({ ratio: 1 });
    await expect(popup.getByRole("button", { name: "Apply", exact: true })).toBeInViewport({ ratio: 1 });
    expect(await popup.locator(".category-body").evaluate((el) => el.scrollHeight > el.clientHeight)).toBe(true);
    await popup.getByRole("textbox").fill("adolescence");
    await popup.getByRole("treeitem", { name: `${long} and adolescence` }).click();
    await popup.getByRole("button", { name: "Apply", exact: true }).click();
    await expect(chip(page, "category")).toHaveText(`${long} / ${long} and adolescence`);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    if (comparePixels()) await expect(page.locator("cedar-resource-filters")).toHaveScreenshot(`long-category-${width}.png`);
  });
