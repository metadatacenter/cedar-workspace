import { comparePixels } from "./browser-tags.mjs";
import { test, expect, dashboard, action, resource, afterHelpDelay } from "./fixtures.mjs";
import { tokenStyles, feedbackSpacing } from './overlay-spacing.mjs';

test("artifact commands support keyboard navigation, Escape, and return focus", async ({
  page,
  api,
}) => {
  await dashboard(page);
  const trigger = page.getByRole("button", {
    name: "Actions for Study metadata",
  });
  await trigger.focus();
  await page.keyboard.press("Enter");
  const enabled = page.locator(".resource-menu button:enabled");
  await expect(enabled.first()).toBeFocused();
  await page.keyboard.press("End");
  await expect(enabled.last()).toBeFocused();
  await page.keyboard.press("Home");
  await expect(enabled.first()).toBeFocused();
  await page.keyboard.press("ArrowDown");
  await expect(enabled.nth(1)).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(trigger).toBeFocused();
  await expect(page.locator(".resource-menu")).toHaveCount(0);
  await action(page, "Permissions");
  const dialog = page.locator("dialog[open]");
  await dialog.getByRole("button", { name: "Done", exact: true }).focus();
  await page.keyboard.press("Tab");
  expect(
    await page.evaluate(() => !!document.activeElement?.closest("dialog")),
  ).toBe(true);
  await expect(page.getByRole("tooltip")).toHaveText("Close permissions");
  await page.keyboard.press("Escape");
  await expect(page.getByRole("tooltip")).toHaveCount(0);
  await expect(dialog).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
  await expect(trigger).toBeFocused();
});

test("picker Escape closes suggestions before closing the containing dialog", async ({
  page,
  api,
}) => {
  await dashboard(page);
  await action(page, "Permissions");
  const input = page.getByRole("combobox", {
    name: "User or group",
    exact: true,
  });
  await input.fill("Research");
  await expect(
    page.locator('cedar-group-picker [role="option"]'),
  ).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.locator('cedar-group-picker [role="option"]')).toHaveCount(
    0,
  );
  await expect(page.locator("dialog[open]")).toBeVisible();
  await expect(input).toBeFocused();
});

test("failed save retains input, sends its revision, and blocks duplicate submission", async ({
  page,
  api,
}) => {
  await dashboard(page);
  await action(page, "Rename");
  api.fail = true;
  api.pending = true;
  const input = page.getByLabel("Name", { exact: true });
  await input.fill("Unsaved study");
  const save = page
    .locator("dialog")
    .getByRole("button", { name: "Rename", exact: true });
  await save.click();
  await expect(page.getByRole("button", { name: "Working…" })).toBeDisabled();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("alert")).toContainText(
    "Your edits have been kept",
  );
  await expect(input).toHaveValue("Unsaved study");
  expect(api.requests.filter((r) => r.method === "PATCH")).toHaveLength(1);
  expect(api.requests.find((r) => r.method === "PATCH").revision).toBe(
    '"fixture-revision"',
  );
  await page.keyboard.press("Escape");
  await expect(page.locator(".confirmation-dialog")).toContainText(
    "Discard unsaved changes?",
  );
  await page
    .locator(".confirmation-dialog")
    .getByRole("button", { name: "Cancel" })
    .click();
  await expect(page.locator(".confirmation-dialog")).toHaveCount(0);
  await input.focus();
  await page.keyboard.press("Escape");
  await page
    .locator(".confirmation-dialog")
    .getByRole("button", { name: "Yes", exact: true })
    .click();
  await expect(page.locator("dialog[open]")).toHaveCount(0);
});

test("delete names its target and cancellation makes no request", async ({
  page,
  api,
}) => {
  await dashboard(page);
  await action(page, "Delete");
  await expect(page.locator("dialog")).toContainText("Study metadata");
  await expect(page.locator("dialog")).toContainText(
    "Delete this template permanently? This cannot be undone.",
  );
  await expect(page.locator("dialog").getByRole("button", {
    name: "Delete", exact: true,
  })).toBeVisible();
  await page.getByRole("button", { name: "Cancel", exact: true }).click();
  expect(api.requests.filter((r) => r.method !== "GET")).toHaveLength(0);
});

test("URL retains search, ordering and page through reload and Back", async ({
  page,
  api,
}) => {
  await page.goto("/dashboard?search=study&search_sort=-name&offset=50");
  await page.getByRole("button", { name: "List view", exact: true }).click();
  await expect(page.locator("th").first()).toHaveAttribute(
    "aria-sort",
    "descending",
  );
  expect(api.requests.some((r) => r.path.endsWith("/search"))).toBe(true);
  await page.getByRole("button", { name: "Name", exact: false }).click();
  await expect(page).toHaveURL(/search_sort=name/);
  await page.reload();
  await expect(page.locator("th").first()).toHaveAttribute(
    "aria-sort",
    "ascending",
  );
  await page.goBack();
  await expect(page).toHaveURL(/offset=50/);
});

test("unsaved metadata cannot be lost by leaving, and read-only mode cannot save", async ({
  page,
  api,
}) => {
  await page.goto("/instances/edit/instance");
  const input = page.getByLabel("Instance name", { exact: true });
  await expect(input).toHaveValue("Study record");
  const saveState = page.locator('.metadata-save-status');
  const indicator = () => saveState.evaluate(el => {
    const style = getComputedStyle(el, '::before');
    return {content: style.content, fill: style.backgroundColor, border: style.borderTopColor, width: style.borderTopWidth};
  });
  // Read from the server and not yet saved here.
  await expect(saveState).toHaveText('Unmodified');
  // Nothing is unsaved, so the dot is hollow.
  expect(await indicator()).toEqual({content: '""', fill: 'rgba(0, 0, 0, 0)', border: 'rgb(180, 83, 9)', width: '2px'});
  await expect(page.locator('label[for="instance-name"]')).toHaveCSS('font-weight', '500');
  await input.fill("Working record");
  await expect(page.locator(".metadata-save-status")).toHaveClass(/is-dirty/);
  expect(await page.locator(".metadata-save-status").evaluate((el) =>
    getComputedStyle(el, "::before").backgroundColor)).toBe("rgb(180, 83, 9)");
  await expect(page.locator(".metadata-toolbar")).toContainText(
    "Modified",
  );
  await page.getByRole("button", { name: "Back to Workspace", exact: true }).click();
  await page
    .locator(".confirmation-dialog")
    .getByRole("button", { name: "Cancel" })
    .click();
  await expect(input).toHaveValue("Working record");
  await input.fill("Study record");
  await expect(page.locator(".metadata-toolbar")).toContainText("Unmodified");
  await expect(page.locator(".metadata-save-status")).not.toHaveClass(/is-dirty/);
  expect((await indicator()).fill).toBe('rgba(0, 0, 0, 0)');
  api.readonly = true;
  await page.reload();
  await expect(input).toHaveAttribute("readonly", "");
  expect((await indicator()).content).toBe('none');
  await expect(
    page.getByRole("button", { name: "Save", exact: true }),
  ).toHaveCount(0);
});

test("field errors are linked to inputs and invalid forms send no write", async ({
  page,
  api,
}) => {
  await dashboard(page);
  await action(page, "Rename");
  const input = page.getByLabel("Name", { exact: true });
  await input.fill("   ");
  await page.locator("dialog").getByRole("button", { name: "Rename", exact: true }).click();
  await expect(input).toHaveAttribute("aria-invalid", "true");
  await expect(page.locator("#name-error")).toHaveText("Enter a name.");
  expect(api.requests.filter((r) => r.method !== "GET")).toHaveLength(0);
});

test("ownership confirmation identifies recipient and cancellation preserves permissions", async ({
  page,
  api,
}) => {
  await dashboard(page);
  await action(page, "Permissions");
  await page
    .getByRole("checkbox", { name: "Make Sam Curator the owner" })
    .click();
  await expect(page.locator(".confirmation-dialog")).toContainText(
    "Sam Curator",
  );
  await expect(page.locator(".confirmation-dialog")).toContainText(
    "Study metadata",
  );
  await page
    .locator(".confirmation-dialog")
    .getByRole("button", { name: "Cancel" })
    .click();
  expect(api.requests.filter((r) => r.method !== "GET")).toHaveLength(0);
});

test("no-match feedback is announced and clearing recovers the picker", async ({
  page,
  api,
}) => {
  await dashboard(page);
  await action(page, "Permissions");
  const input = page.getByRole("combobox", {
    name: "User or group",
    exact: true,
  });
  await input.fill("absent user");
  await expect(page.locator("cedar-group-picker").getByRole("status")).toContainText("No matches found");
  await input.fill("");
  await expect(page.getByText("No matches found.")).toHaveCount(0);
  await input.fill("Research");
  await page.keyboard.press("Enter");
  await expect(
    page.getByRole("button", { name: "Add", exact: true }),
  ).toBeEnabled();
});

test("New menu offers only supported creation actions", async ({
  page,
  api,
}) => {
  await dashboard(page);
  await page.getByRole("button", { name: "New", exact: true }).click();
  const menu = page.locator(".new-menu nav");
  await expect(menu).toBeVisible();
  await expect(menu.locator("a, button")).toHaveText([
    "Folder",
    "Template",
    "Element",
    "Field",
    "Value constraint",
  ]);
  await expect(page.locator('input[type="file"]')).toHaveCount(0);
});

test("the way back from a designer is the address the router wrote", async ({
  page,
  api,
}) => {
  await dashboard(page);
  await page.goto("/dashboard?search=study:metadata");
  await expect(page.getByText("Search results for “study:metadata”")).toBeVisible();
  await page.getByRole("button", { name: "New", exact: true }).click();
  const href = await page
    .locator(".new-menu nav")
    .getByRole("link", { name: "Template", exact: true })
    .getAttribute("href");
  expect(page.url()).toContain("search=study:metadata");
  expect(new URL(href).searchParams.get("returnTo")).toBe(page.url());
});

test("group members are removed only once confirmed and show a success notice", async ({
  page,
  api,
}) => {
  page.on("dialog", () => {
    throw new Error("Unexpected browser popup");
  });
  await page.goto("/groups");
  await page.getByRole("tab", { name: "Create group", exact: true }).click();
  await page.getByLabel("Group name", { exact: true }).fill("Research team");
  await page.getByRole("button", { name: "Create group", exact: true }).click();
  await expect(page.locator(".groups-member-row")).toHaveCount(2);
  await page.getByRole("button", { name: "Dismiss notification" }).click();
  const remove = page
    .locator(".groups-member-row")
    .filter({ hasText: "Sam Curator" })
    .getByRole("button");
  const confirmation = page.locator("dialog.confirmation-dialog");
  await remove.click();
  await expect(confirmation).toContainText("Remove Sam Curator from group “Research team”?");
  await expect(confirmation.locator('[data-cedar-icon="delete"]')).toHaveCount(1);
  await expect(confirmation.locator('[data-cedar-icon="user"]')).toHaveCount(1);
  // A refusal leaves the member and returns focus to the button that asked.
  await confirmation.getByRole("button", { name: "Cancel", exact: true }).click();
  await expect(confirmation).toHaveCount(0);
  await expect(remove).toBeFocused();
  await expect(page.locator(".groups-member-row")).toHaveCount(2);
  await expect(page.locator(".toast")).toHaveCount(0);
  expect(api.requests.filter((r) => r.method === "PUT")).toHaveLength(0);
  await remove.click();
  await confirmation.getByRole("button", { name: "Yes", exact: true }).click();
  await expect(page.locator(".groups-member-row")).toHaveCount(1);
  // The toast shows the notice, and the page's status region says what changed.
  await expect(page.locator(".toast")).toHaveText("Group members saved.");
  await expect(page.locator(".groups-announcement")).toHaveText("Sam Curator removed from the group.");
  await tokenStyles(page.locator('.toast'), feedbackSpacing);
  expect(api.requests.filter((r) => r.method === "PUT")).toHaveLength(1);
  if (comparePixels())
    await expect(page.locator(".toast")).toHaveScreenshot(
      "group-success-toast.png",
    );
  await page.getByRole("button", { name: "Dismiss notification" }).click();
  await expect(page.locator(".toast")).toHaveCount(0);
});

test("group creation errors do not offer unrelated reloads, but stale edits can recover", async ({ page, api }) => {
  await page.goto("/groups");
  const search = page.getByRole("combobox", { name: "Find a group", exact: true });
  await search.fill("Research");
  await search.press("Enter");
  await expect(page.getByLabel("Name", { exact: true })).toHaveValue("Research team");
  await page.getByRole("tab", { name: "Create group", exact: true }).click();
  await page.route("**/api/group/groups", route => route.request().method() === "POST"
    ? route.fulfill({ status: 409, json: { message: "Group names must be unique" } })
    : route.fallback());
  const name = page.getByLabel("Group name", { exact: true });
  await name.fill("Research team");
  await page.getByRole("button", { name: "Create group", exact: true }).click();
  await expect(page.getByRole("alert")).toContainText("Group names must be unique");
  await expect(name).toHaveValue("Research team");
  await expect(page.getByRole("button", { name: "Reload group" })).toHaveCount(0);
  await page.getByRole("tab", { name: "Manage groups", exact: true }).click();
  api.fail = true;
  await page.getByLabel("Name", { exact: true }).fill("My edit");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByRole("button", { name: "Reload group" })).toBeVisible();
  await expect(page.getByLabel("Name", { exact: true })).toHaveValue("My edit");
  api.fail = false;
  await page.getByRole("button", { name: "Reload group" }).click();
  await expect(page.getByLabel("Name", { exact: true })).toHaveValue("My edit");
  await expect(page.getByRole("alert")).toHaveCount(0);
});

test("success toast expires and pauses while hovered without blocking the form", async ({
  page,
  api,
}) => {
  await page.clock.install();
  await page.goto("/groups");
  await page.getByRole("tab", { name: "Create group", exact: true }).click();
  await page.getByLabel("Group name", { exact: true }).fill("Research team");
  await page.getByRole("button", { name: "Create group", exact: true }).click();
  const toast = page.locator(".toast");
  await expect(toast).toBeVisible();
  await toast.hover();
  await page.clock.runFor(7000);
  await expect(toast).toBeVisible();
  await page.getByLabel("Name", { exact: true }).click();
  await page.getByLabel("Name", { exact: true }).fill("Updated group");
  await page.clock.runFor(6100);
  await expect(toast).toHaveCount(0);
  await expect(page.getByLabel("Name", { exact: true })).toHaveValue(
    "Updated group",
  );
});

for (const [label, field] of [
  ["Last modified", "lastUpdatedOnTS"],
]) {
  test(`${label} sorting shows direction and survives reload`, async ({
    page,
    api,
  }) => {
    await page.goto("/dashboard?offset=50");
    await page.getByRole("button", { name: "List view", exact: true }).click();
    const heading = page.getByRole("columnheader", {
      name: label,
      exact: true,
    });
    const button = heading.getByRole("button", { name: label });
    await button.click();
    await expect(page).toHaveURL(new RegExp(`sort=-${field}`));
    await expect(heading).toHaveAttribute("aria-sort", "descending");
    await expect(page).not.toHaveURL(/offset=50/);
    await button.click();
    await expect(page).toHaveURL(new RegExp(`sort=${field}`));
    await expect(heading).toHaveAttribute("aria-sort", "ascending");
    await expect(
      heading.locator('[data-cedar-icon="chevron-up"]'),
    ).toBeVisible();
    await button.click();
    await expect(page).toHaveURL(new RegExp(`sort=-${field}`));
    await expect(heading).toHaveAttribute("aria-sort", "descending");
    await expect(
      heading.locator('[data-cedar-icon="chevron-down"]'),
    ).toBeVisible();
    await page.reload();
    await page.getByRole("button", { name: "List view", exact: true }).click();
    await expect(heading).toHaveAttribute("aria-sort", "descending");
    await expect(
      heading.locator('[data-cedar-icon="chevron-down"]'),
    ).toBeVisible();
    await expect(
      page.getByRole("columnheader", { name: "Name" }),
    ).toHaveAttribute("aria-sort", "none");
  });
}

test("folder separators have no surrounding spacing in navigation, details and destinations", async ({
  page,
  api,
}) => {
  api.pathInfo = [
    { "@id": "root", "schema:name": "/" },
    { "@id": "users", "schema:name": "Users" },
    { "@id": "home", "schema:name": "My workspace" },
  ];
  await dashboard(page);
  async function unspaced(locator, count) {
    await expect(locator).toHaveCount(count);
    for (const separator of await locator.all()) {
      expect(
        await separator.evaluate((node) => {
          const style = getComputedStyle(node);
          return {
            start: style.marginInlineStart,
            end: style.marginInlineEnd,
          };
        }),
      ).toEqual({ start: "0px", end: "0px" });
      await expect(separator).toHaveAttribute("aria-hidden", "true");
    }
  }
  await unspaced(page.locator(".breadcrumbs .breadcrumb-separator"), 2);
  await page.locator("tbody tr").first().focus();
  await page.keyboard.press("Enter");
  await unspaced(page.locator(".information .breadcrumb-separator"), 2);
  // A path without the resource at its end still names every folder, the last included.
  await expect(page.locator(".information .location-label + dd > span")).toHaveText(
    "All/Users/My workspace",
  );
  await page
    .getByRole("button", { name: "Actions for Study metadata" })
    .click();
  await page
    .locator(".resource-menu")
    .getByRole("button", { name: "Move", exact: true })
    .click();
  await unspaced(page.locator("dialog .breadcrumbs .breadcrumb-separator"), 2);
  await expect(page.locator("dialog .breadcrumbs button")).toHaveText([
    "All", "Users", "My workspace",
  ]);
  await expect(
    page.locator("dialog .breadcrumbs button").filter({ hasText: "/" }),
  ).toHaveCount(0);
});

test("trails mute their ancestors and colour the current folder in navigation and destinations", async ({
  page,
  api,
}) => {
  api.pathInfo = [
    { "@id": "root", "schema:name": "/" },
    { "@id": "users", "schema:name": "Users" },
    { "@id": "home", "schema:name": "My workspace" },
  ];
  await dashboard(page);
  const trail = page.getByRole("navigation", { name: "Folder breadcrumb" });
  await expect(trail.locator("a:not([aria-current])")).toHaveText(["All", "Users"]);
  await tokenStyles(trail.locator("a:not([aria-current])"), { color: "--cedar-text-muted" });
  await expect(trail.locator("[aria-current]")).toHaveText("My workspace");
  await tokenStyles(trail.locator("[aria-current]"), { color: "--cedar-color-primary" });
  await page
    .getByRole("button", { name: "Actions for Study metadata" })
    .click();
  await page
    .locator(".resource-menu")
    .getByRole("button", { name: "Move", exact: true })
    .click();
  const destination = page.locator("dialog .breadcrumbs");
  await expect(destination.locator("button:not([aria-current])")).toHaveText(["All", "Users"]);
  await tokenStyles(destination.locator("button:not([aria-current])"), { color: "--cedar-text-muted" });
  await expect(destination.locator("button[aria-current]")).toHaveText("My workspace");
  await tokenStyles(destination.locator("button[aria-current]"), { color: "--cedar-color-primary" });
});

test("profile sections expose labelled copy actions for API examples", async ({
  page,
  api,
}) => {
  await page.addInitScript(() => {
    Object.defineProperty(navigator, "clipboard", {
      value: {
        writeText: async (text) => {
          window.profileCopied = text;
        },
      },
    });
  });
  await page.goto("/profile");
  await expect(page.locator(".account-section-heading")).toHaveCount(3);
  await expect(page.locator(".account-section-heading cedar-icon")).toHaveCount(
    3,
  );
  const example = page.locator(".profile-example").first();
  const text = await example.locator("code").textContent();
  await example
    .getByRole("button", {
      name: "Copy example: List your home folder contents",
    })
    .click();
  await expect.poll(() => page.evaluate(() => window.profileCopied)).toBe(text);
  expect(text).toContain("<API_KEY>");
});

for (const route of ["settings", "privacy", "profile"]) {
  test(`${route} is a styled standalone account page`, async ({
    page,
    api,
  }, testInfo) => {
    await page.goto("/" + route);
    await expect(page.locator(".account-card").first()).toBeVisible();
    await expect(
      page.getByRole("navigation", { name: "Account pages" }),
    ).toHaveCount(0);
    await expect(page.locator(".account-section-heading").first()).toHaveCSS(
      "border-bottom-width",
      "1px",
    );
    for (const width of [1440, 375]) {
      await page.setViewportSize({ width, height: 900 });
      expect(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= window.innerWidth,
        ),
      ).toBe(true);
      await page.screenshot({
        path: testInfo.outputPath(`${route}-${width}.png`),
      });
    }
  });
}

test("metadata errors and nonblocking warnings share centered, expandable summaries", async ({
  page,
  api,
}, testInfo) => {
  await page.goto("/instances/edit/instance");
  await expect(page.getByLabel("Instance name")).toHaveValue("Study record");
  await page.evaluate(() => {
    const cee = document.querySelector("cedar-embeddable-editor");
    cee.dataQualityReport = {
      isValid: false,
      problems: [
        { path: ["Title"], code: "required", message: "A value is required." },
        // This layout needs a malformed value wrapper, not a string with an invalid email format.
        { path: ["Email"], code: "valueShape", message: "Enter a valid email." },
      ],
    };
    cee.dispatchEvent(new CustomEvent("change"));
  });
  const errors = page.getByLabel("Metadata errors");
  const warnings = page.getByLabel("Metadata warnings");
  expect(api.requests.some((r) => r.method !== "GET")).toBe(false);
  await expect(errors.locator("summary")).toContainText("1 error");
  await expect(warnings.locator("summary")).toContainText("1 warning");
  await expect(
    page.getByRole("button", { name: "Save", exact: true }),
  ).toBeDisabled();
  // A refused Save says why on hover.
  await page.locator(".metadata-save-action").hover();
  await expect(page.getByRole("tooltip")).toHaveText(
    "Cannot save until errors are fixed",
  );
  await page.mouse.move(0, 0);
  await expect(page.getByRole("tooltip")).toHaveCount(0);
  await errors.locator("summary").click();
  await expect(errors.locator("li")).toBeVisible();
  await warnings.locator("summary").click();
  await expect(warnings.locator("li")).toBeVisible();
  // Each listed problem leads to its field, wherever CEE has it, and reads as a line of text.
  const link = errors.getByRole("button", { name: "Email: Enter a valid email." });
  await expect(link).toHaveCSS("padding", "0px");
  await expect(link).toHaveCSS("text-decoration-line", "underline");
  // A line of text takes no hover fill, whatever the page's buttons do.
  await link.hover();
  await expect(link).toHaveCSS("background-color", "rgba(0, 0, 0, 0)");
  await page
    .locator(".metadata-content")
    .screenshot({ path: testInfo.outputPath("metadata-problem-links.png") });
  await link.click();
  await warnings.getByRole("button", { name: "Title: A required value is missing." }).click();
  // The fields an older report leaves out arrive with their empty values.
  const empty = { occurrences: [], field: "", inputType: null };
  expect(await page.evaluate(() => window.__ceeReveals)).toEqual([
    { path: ["Email"], code: "valueShape", message: "Enter a valid email.", severity: "error", ...empty },
    { path: ["Title"], code: "required", message: "A value is required.", severity: "warning", ...empty },
  ]);
  await expect(warnings).toHaveCSS("color", "rgb(180, 83, 9)");
  await page.evaluate(() => {
    const cee = document.querySelector("cedar-embeddable-editor");
    cee.dataQualityReport.problems.pop();
    cee.dispatchEvent(new CustomEvent("change"));
  });
  await expect(errors).toHaveCount(0);
  await expect(
    page.getByRole("button", { name: "Save", exact: true }),
  ).toBeEnabled();
  // An enabled Save needs no explanation.
  await page.locator(".metadata-save-action").hover();
  await afterHelpDelay(page);
  await expect(page.getByRole("tooltip")).toHaveCount(0);
});

// A template can hide a field from the form and still require it. The warning stays, and says
// beside it that the form hides the field, because pressing it cannot show the field.
test("a problem whose field the form hides says so beside it", async ({ page, api }, testInfo) => {
  await page.route("**/templates/template", (route) =>
    route.fulfill({
      json: {
        "@id": "template",
        "schema:name": "Study metadata",
        properties: {
          Title: { "schema:name": "Title", _ui: { inputType: "textfield" } },
          source: { "schema:name": "Sample source", _ui: { inputType: "textfield", hidden: true } },
        },
      },
    }),
  );
  await page.goto("/instances/edit/instance");
  await expect(page.getByLabel("Instance name")).toHaveValue("Study record");
  await page.evaluate(() => {
    const cee = document.querySelector("cedar-embeddable-editor");
    cee.dataQualityReport = {
      isValid: false,
      problems: [
        { path: ["Title"], code: "required", message: "A value is required." },
        { path: ["source"], code: "required", message: "A value is required." },
      ],
    };
    cee.dispatchEvent(new CustomEvent("change"));
  });
  const warnings = page.getByLabel("Metadata warnings");
  await warnings.locator("summary").click();
  const hidden = warnings.getByRole("button", { name: "Sample source: A required value is missing." });
  await expect(hidden).toHaveAccessibleDescription("The field is hidden in this form.");
  await expect(warnings.locator("li").nth(1)).toHaveText(
    "Sample source: A required value is missing. The field is hidden in this form.",
  );
  // A field the form shows gets no such note.
  const shown = warnings.getByRole("button", { name: "Title: A required value is missing." });
  await expect(shown).not.toHaveAttribute("aria-describedby");
  await expect(warnings.locator("li").first()).toHaveText("Title: A required value is missing.");
  await page
    .locator(".metadata-issues")
    .screenshot({ path: testInfo.outputPath("metadata-hidden-field.png") });
  expect(api.requests.some((r) => r.method !== "GET")).toBe(false);
});

// At 390px the toolbar wraps onto a second line, and the summaries follow it down above the scroll pane.
for (const width of [1440, 390])
  test(`metadata summaries stay beneath the toolbar while a long form scrolls, ${width}px`, async ({ page, api }) => {
    await page.setViewportSize({ width, height: 700 });
    await page.goto("/instances/edit/instance");
    await expect(page.getByLabel("Instance name")).toHaveValue("Study record");
    await page.evaluate(() => {
      const cee = document.querySelector("cedar-embeddable-editor");
      cee.style.display = "block";
      cee.innerHTML = Array.from({ length: 60 }, (_, i) => `<p id="field-${i}" style="height:40px;margin:0">Field ${i}</p>`).join("");
      cee.dataQualityReport = {
        isValid: false,
        problems: [
          { path: ["Title"], code: "required", message: "A value is required." },
          { path: ["Email"], code: "valueShape", message: "Enter a valid email." },
        ],
      };
      cee.dispatchEvent(new CustomEvent("change"));
    });
    // Scroll the dedicated form pane at a known offset; wheel acceleration varies by engine.
    await page.evaluate(() => {
      document.querySelector(".metadata-scroll").scrollTo({ top: 1500, behavior: "instant" });
    });
    await expect.poll(() => page.evaluate(() => document.querySelector(".metadata-scroll").scrollTop)).toBeGreaterThan(1000);
    expect(await page.evaluate(() => scrollY)).toBe(0);
    const toolbar = await page.locator(".metadata-toolbar").boundingBox();
    const issues = await page.locator(".metadata-issues").boundingBox();
    const pane = await page.locator(".metadata-scroll").boundingBox();
    expect(toolbar.y).toBe(0);
    expect(issues.y).toBeCloseTo(toolbar.height, 0);
    expect(pane.y).toBeCloseTo(issues.y + issues.height, 0);
    await expect(page.getByLabel("Metadata errors").locator("summary")).toBeInViewport();
    await expect(page.getByLabel("Metadata warnings").locator("summary")).toBeInViewport();
    // A field scrolled into view, by Tab or by a listed problem, comes to rest below the summaries.
    const fieldTop = await page.evaluate(() => {
      const field = document.getElementById("field-50");
      field.scrollIntoView({ block: "start" });
      return field.getBoundingClientRect().top;
    });
    expect(fieldTop).toBeGreaterThanOrEqual(Math.floor(issues.y + issues.height));
  });

test("focusing a shadow-root input clipped by the metadata scroll pane reveals its full 36px field box", async ({
  page,
  api,
}) => {
  await page.setViewportSize({ width: 375, height: 667 });
  await page.goto("/instances/edit/instance");
  await expect(page.getByLabel("Instance name")).toHaveValue("Study record");
  await page.evaluate(() => {
    const cee = document.querySelector("cedar-embeddable-editor");
    cee.style.display = "block";
    const root = cee.shadowRoot ?? cee.attachShadow({ mode: "open" });
    root.innerHTML = `
      <div style="height: 300px"></div>
      <div class="mat-mdc-text-field-wrapper" style="display:flex;align-items:center;height:36px;padding:7.5px 0;box-sizing:border-box">
        <span id="number-label" style="display:none">Number</span>
        <input type="number" aria-labelledby="number-label" value="42.5" style="height:21px;line-height:21px;width:240px;border:0;padding:0" />
        <button type="button" aria-label="Clear" style="width:36px;height:36px;padding:0;border:0">×</button>
      </div>
      <div style="height: 1200px"></div>
    `;
    cee.dataQualityReport = {
      isValid: false,
      problems: [{ path: ["Title"], code: "required", message: "A value is required." }],
    };
    cee.dispatchEvent(new CustomEvent("change"));
  });
  // Position the 36px field wrapper 17px past the top of the scroll pane, clipping the 21px input's top edge.
  await page.evaluate(() => {
    const pane = document.querySelector(".metadata-scroll");
    const wrapper = document.querySelector("cedar-embeddable-editor").shadowRoot.querySelector(".mat-mdc-text-field-wrapper");
    pane.scrollTop += wrapper.getBoundingClientRect().top - (pane.getBoundingClientRect().top - 17);
  });
  const spinbutton = page.locator("cedar-embeddable-editor").getByRole("spinbutton", { name: "Number", exact: true });
  await spinbutton.focus();
  const geometry = await page.evaluate(() => {
    const pane = document.querySelector(".metadata-scroll").getBoundingClientRect();
    const wrapper = document.querySelector("cedar-embeddable-editor").shadowRoot.querySelector(".mat-mdc-text-field-wrapper").getBoundingClientRect();
    const input = document.querySelector("cedar-embeddable-editor").shadowRoot.querySelector("input");
    const box = input.getBoundingClientRect();
    const hit = document.querySelector("cedar-embeddable-editor").shadowRoot.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2);
    return { paneTop: pane.top, wrapperTop: wrapper.top, inputTop: box.top, receives: hit === input };
  });
  expect(geometry.wrapperTop).toBeGreaterThanOrEqual(geometry.paneTop);
  expect(geometry.inputTop).toBeGreaterThanOrEqual(geometry.paneTop);
  expect(geometry.receives).toBe(true);
});

test("returning from the metadata editor selects the instance it opened", async ({ page, api }) => {
  const instance = { ...resource, "@id": "instance", resourceType: "instance", "schema:name": "Study record" };
  await page.route(/\/folders\/[^/]+\/contents/, (route) =>
    route.fulfill({ json: { resources: [resource, instance], totalCount: 2, pathInfo: [] } }),
  );
  // The shared fixture answers every report with the template; this one is the instance's.
  await page.route(/\/template-instances\/instance\/report/, (route) => route.fulfill({ json: instance }));
  await page.goto("/dashboard");
  const card = page.locator('[data-resource-id="instance"]');
  await card.click({ position: { x: 8, y: 60 } });
  await expect(card).toHaveAttribute("aria-selected", "true");
  await card.dblclick({ position: { x: 8, y: 60 } });
  await expect(page).toHaveURL(/\/instances\/edit\/instance/);
  await expect(page.getByLabel("Instance name")).toHaveValue("Study record");
  await page.locator("cedar-workspace-return").getByRole("button", { name: "Back to Workspace", exact: true }).click();
  await expect(page).toHaveURL(/\/dashboard/);
  await expect(card).toHaveAttribute("aria-selected", "true");
  await expect(page).not.toHaveURL(/selected=/);
});

test("links in the Info panel return to the artifact whose panel held them", async ({ page, api }) => {
  // An instance of the template that this folder does not hold.
  const instance = { ...resource, "@id": "instance", resourceType: "instance", "schema:name": "Study record" };
  await page.route(/\/search\?[^#]*is_based_on/, (route) =>
    route.fulfill({ json: { resources: [instance], totalCount: 1, pathInfo: [] } }),
  );
  await page.goto("/dashboard");
  const card = page.locator('[data-resource-id="template"]');
  await card.click({ position: { x: 8, y: 60 } });
  await expect(card).toHaveAttribute("aria-selected", "true");
  const info = page.locator(".information");
  const toInstance = info.getByRole("link", { name: "Study record", exact: true });
  await expect(toInstance).toBeVisible();
  const links = info.locator('a[href*="returnTo"]');
  expect(await links.count()).toBeGreaterThan(1);
  for (const href of await links.evaluateAll((all) => all.map((a) => a.href))) {
    const back = new URL(new URL(href).searchParams.get("returnTo"));
    expect(back.searchParams.get("selected"), href).toBe("template");
  }
  await toInstance.click();
  await expect(page).toHaveURL(/\/instances\/edit\/instance/);
  await expect(page.getByLabel("Instance name")).toHaveValue("Study record");
  await page.locator("cedar-workspace-return").getByRole("button", { name: "Back to Workspace", exact: true }).click();
  await expect(page).toHaveURL(/\/dashboard/);
  await expect(card).toHaveAttribute("aria-selected", "true");
  await expect(info).toContainText("Study metadata");
});

test("Back from a folder opened in the Info panel selects that folder again", async ({ page, api }) => {
  const folder = { ...resource, "@id": "child", resourceType: "folder", "schema:name": "Study folder" };
  await page.route(/\/folders\/home\/contents/, (route) =>
    route.fulfill({ json: { resources: [resource, folder], totalCount: 2, pathInfo: [] } }),
  );
  await page.route(/\/folders\/child(?:\/contents)?(?:\?|$)/, (route) =>
    route.fulfill({
      json: new URL(route.request().url()).pathname.endsWith("/contents")
        ? { resources: [], totalCount: 0, pathInfo: [folder] }
        : folder,
    }),
  );
  await page.goto("/dashboard");
  const card = page.locator('[data-resource-id="child"]');
  await card.click({ position: { x: 8, y: 60 } });
  await expect(card).toHaveAttribute("aria-selected", "true");
  const info = page.locator(".information");
  await info.getByRole("link", { name: "Open folder", exact: true }).click();
  await expect(page).toHaveURL(/folderId=child/);
  await expect(info).toContainText("Select an item to see its details");
  await page.goBack();
  await expect(card).toHaveAttribute("aria-selected", "true");
  await expect(info.locator("h2")).toHaveText("Study folder");
  await expect(page).not.toHaveURL(/selected=/);
});

// Leaving for an editor and coming back shows the Info panel on the tab it was left on.
for (const tab of ["Details", "Version"]) {
  test(`returning from the metadata editor keeps the Info panel on ${tab}`, async ({ page, api }) => {
    await page.goto("/dashboard");
    const card = page.locator('[data-resource-id="template"]');
    await card.click({ position: { x: 8, y: 60 } });
    await expect(card).toHaveAttribute("aria-selected", "true");
    const info = page.locator(".information");
    await info.getByRole("tab", { name: tab, exact: true }).click();
    await card.locator(".explorer-populate").click();
    await expect(page).toHaveURL(/\/instances\/create\/template/);
    await page.locator("cedar-workspace-return").getByRole("button", { name: "Back to Workspace", exact: true }).click();
    await expect(page).toHaveURL(/\/dashboard/);
    await expect(card).toHaveAttribute("aria-selected", "true");
    await expect(info.getByRole("tab", { name: tab, exact: true })).toHaveAttribute("aria-selected", "true");
    await expect(page).not.toHaveURL(/[?&](selected|tab)=/);
  });
}

// A version opened from the Version tab returns to that tab, selecting the version when this
// folder holds it and the artifact whose history named it when it does not.
for (const listed of [false, true]) {
  test(`a version opened from the Version tab returns on that tab, listed=${listed}`, async ({ page, api }) => {
    const version = (id, number) => ({ ...resource, "@id": id, "pav:version": number, "bibo:status": "bibo:published" });
    const newer = version("newer", "2.0.0");
    const versions = [newer, version("template", "1.0.0")];
    await page.route(/\/templates\/(template|newer)\/report/, (route) => {
      const id = new URL(route.request().url()).pathname.split("/").at(-2);
      return route.fulfill({ json: { ...(id === "newer" ? newer : resource), versions } });
    });
    if (listed)
      await page.route(/\/folders\/[^/]+\/contents/, (route) =>
        route.fulfill({ json: { resources: [resource, newer], totalCount: 2, pathInfo: [] } }),
      );
    await page.route((url) => url.pathname === "/templates/edit/newer", (route) =>
      route.fulfill({ contentType: "text/html", body: "<h1>Designer</h1>" }),
    );
    await page.goto("/dashboard");
    await page.locator('[data-resource-id="template"]').click({ position: { x: 8, y: 60 } });
    const info = page.locator(".information");
    await info.getByRole("tab", { name: "Version", exact: true }).click();
    await info.locator(".latest-version").getByRole("link").click();
    await expect(page).toHaveURL((url) => url.pathname === "/templates/edit/newer");
    // The Designer returns to the address it was given.
    await page.goto(new URL(page.url()).searchParams.get("returnTo"));
    const back = page.locator(`[data-resource-id="${listed ? "newer" : "template"}"]`);
    await expect(back).toHaveAttribute("aria-selected", "true");
    await expect(info.getByRole("tab", { name: "Version", exact: true })).toHaveAttribute("aria-selected", "true");
    await expect(page).not.toHaveURL(/[?&](selected|tab)=/);
  });
}

test("new metadata is unmodified until edited, and saved once persisted", async ({ page, api }) => {
  await page.route(/\/template-instances(?:\?|$)/, route => route.fulfill({
    json: { ...route.request().postDataJSON(), "@id": "instance" },
    headers: { ETag: '\"saved-revision\"' },
  }));
  await page.goto("/instances/create/template");
  const state = page.locator(".metadata-save-status");
  await expect(state).toHaveText("Unmodified");
  await expect(state).not.toHaveClass(/is-dirty/);
  expect(await state.evaluate(el => getComputedStyle(el, "::before").backgroundColor)).toBe("rgba(0, 0, 0, 0)");
  const name = page.getByLabel("Instance name", { exact: true });
  const original = await name.inputValue();
  await name.fill("Changed draft");
  await expect(state).toHaveText("Modified");
  await expect(state).toHaveClass(/is-dirty/);
  await name.fill(original);
  await expect(state).toHaveText("Unmodified");
  await name.fill("Changed draft");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(state).toHaveText("Saved");
  await expect(state).not.toHaveClass(/is-dirty/);
});

test("the Version header reads as the sortable ones, and the date and version columns fit their content", async ({ page, api }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await dashboard(page);
  const headers = page.locator("thead th");
  await expect(headers.nth(2)).toHaveText("Version");
  const look = (el) => {
    const style = getComputedStyle(el);
    return [style.color, style.fontSize, style.fontWeight, style.paddingLeft, style.paddingTop, Math.round(el.getBoundingClientRect().height)];
  };
  expect(await headers.nth(2).locator(".column-label").evaluate(look)).toEqual(
    await headers.nth(1).locator("button").evaluate(look),
  );
  // Each column is as wide as its widest header or cell, and no wider.
  const slack = () =>
    page.locator("table").evaluate((table) =>
      [2, 3].map((column) => {
        const cells = [...table.querySelectorAll(`tr > :nth-child(${column})`)];
        const widest = Math.max(
          ...cells.map((cell) => {
            const range = document.createRange();
            range.selectNodeContents(cell);
            const style = getComputedStyle(cell);
            return range.getBoundingClientRect().width + parseFloat(style.paddingLeft) + parseFloat(style.paddingRight);
          }),
        );
        return Math.round(cells[0].getBoundingClientRect().width - widest);
      }),
    );
  expect(await slack()).toEqual([0, 0]);
  // Sorting by date shows the chevron in the place kept for it, so the column keeps its width.
  const width = () => headers.nth(1).evaluate((el) => el.getBoundingClientRect().width);
  const before = await width();
  await headers.nth(1).locator("button").click();
  await expect(page).toHaveURL(/sort=-lastUpdatedOnTS/);
  await expect(headers.nth(1).locator("cedar-icon")).toBeVisible();
  expect(await width()).toBe(before);
});

test("column headers centre their labels and chevrons in the header row", async ({ page, api }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await dashboard(page);
  // Labels that share every property can still render at different heights, so each label's
  // text and chevron are measured where they are drawn, against the centre of the label.
  const offsets = await page.locator("thead th").evaluateAll((headers) =>
    headers.slice(0, 3).map((header) => {
      const label = header.querySelector("button, .column-label");
      const text = [...label.childNodes].find((node) => node.nodeType === Node.TEXT_NODE && node.textContent.trim());
      const range = document.createRange();
      range.selectNodeContents(text);
      const centre = (rect) => rect.top + rect.height / 2;
      // Rounding settles sub-pixel noise; adding zero turns -0 into 0.
      const offset = (rect) => Math.round((centre(rect) - centre(label.getBoundingClientRect())) * 100) / 100 + 0;
      const chevron = label.querySelector("cedar-icon");
      return [text.textContent.trim(), offset(range.getBoundingClientRect()), chevron && offset(chevron.getBoundingClientRect())];
    }),
  );
  expect(offsets).toEqual([
    ["Name", 0, 0],
    ["Last modified", 0, 0],
    ["Version", 0, null],
  ]);
});
