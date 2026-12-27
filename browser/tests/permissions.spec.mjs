import { test, expect, dashboard, action, resource } from "./fixtures.mjs";
import AxeBuilder from "@axe-core/playwright";
import { focusedControl } from "./focus.mjs";
import { tokenStyles, menuItemSpacing } from './overlay-spacing.mjs';

const owner = { "@id": "owner", firstName: "Alex", lastName: "Researcher" };
const user = { "@id": "collaborator", firstName: "Sam", lastName: "Curator" };
const group = { "@id": "team", "schema:name": "Research team" };

test("principal picker keeps pointer and keyboard selection readable and synchronized", async ({ page, api }) => {
  await page.route("**/templates/template/permissions", route => route.fulfill({
    json: { owner, userPermissions: [], groupPermissions: [] }, headers: { ETag: '"acl"' },
  }));
  await dashboard(page);
  await action(page, "Permissions");
  const input = page.getByRole("combobox", { name: "User or group" });
  await input.fill("r");
  const team = page.getByRole("option", { name: "Research team (Group)", exact: true });
  const sam = page.getByRole("option", { name: "Sam Curator", exact: true });
  await expect(team).toHaveAttribute("aria-selected", "true");
  await tokenStyles(page.locator('cedar-group-picker [role="option"]'), menuItemSpacing);
  await sam.hover();
  await expect(sam).toHaveAttribute("aria-selected", "true");
  await expect(team).toHaveAttribute("aria-selected", "false");
  expect((await new AxeBuilder({ page }).include("cedar-group-picker").analyze()).violations).toEqual([]);
  await input.press("ArrowUp");
  await expect(team).toHaveAttribute("aria-selected", "true");
  await expect(sam).toHaveAttribute("aria-selected", "false");
  await expect(sam).toHaveCSS("background-color", "rgba(0, 0, 0, 0)");
  await sam.click();
  await expect(input).toHaveValue("Sam Curator");
  await expect(page.getByRole("listbox")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Add", exact: true })).toBeEnabled();
});

for (const kind of ["user", "group"]) {
  test(`adding and removing a ${kind} preserves the permissions form while saving and refreshing`, async ({ page, api }) => {
    let permissions = { owner, userPermissions: [], groupPermissions: [] };
    let finishWrite;
    let finishReport;
    const writes = [];
    await page.route("**/templates/template/permissions", async route => {
      if (route.request().method() === "PUT") {
        const submitted = route.request().postDataJSON();
        writes.push(submitted);
        await new Promise(resolve => { finishWrite = resolve; });
        // Answer as the server would: it keeps what it was sent and knows no other principal.
        if (!submitted.userPermissions.every(g => g.user["@id"] === user["@id"]) ||
          !submitted.groupPermissions.every(g => g.group["@id"] === group["@id"]))
          return route.fulfill({ status: 400, json: { message: "Unknown principal" } });
        permissions = {
          owner,
          userPermissions: submitted.userPermissions.map(g => ({ ...g, user })),
          groupPermissions: submitted.groupPermissions.map(g => ({ ...g, group })),
        };
      }
      await route.fulfill({ json: permissions, headers: { ETag: '"acl"' } });
    });
    await dashboard(page);
    await action(page, "Permissions");
    const dialog = page.getByRole("dialog", { name: "Permissions", exact: true });
    const input = dialog.getByRole("combobox", { name: "User or group" });
    await expect(input).toBeEnabled();
    await input.evaluate(el => { window.originalPermissionPicker = el; });
    const table = dialog.getByRole("table", { name: "Direct resource permissions" });
    const initialTop = (await table.boundingBox()).y;
    await page.route("**/templates/template/report", async route => {
      await new Promise(resolve => { finishReport = resolve; });
      await route.fulfill({ json: resource });
    });
    const name = kind === "user" ? "Sam Curator" : "Research team";
    await input.fill(name);
    await page.getByRole("option", { name: kind === "user" ? name : name + " (Group)", exact: true }).click();
    for (const operation of ["add", "remove"]) {
      finishWrite = undefined;
      finishReport = undefined;
      await dialog.getByRole("button", { name: operation === "add" ? "Add" : "Remove direct role for " + name, exact: true }).click();
      if (operation === "remove")
        await page.locator("dialog.confirmation-dialog").getByRole("button", { name: "Yes", exact: true }).click();
      await expect.poll(() => !!finishWrite).toBe(true);
      // The write grants the chosen principal the role a new grant starts with, or removes it.
      const granted = operation === "add" ? [{ [kind]: { "@id": (kind === "user" ? user : group)["@id"] }, role: "viewer" }] : [];
      expect(writes.at(-1)).toEqual({
        owner: { "@id": owner["@id"] },
        userPermissions: kind === "user" ? granted : [],
        groupPermissions: kind === "group" ? granted : [],
      });
      await expect(input).toBeDisabled();
      expect((await table.boundingBox()).y).toBe(initialTop);
      finishWrite();
      await expect.poll(() => !!finishReport).toBe(true);
      await expect(input).toBeVisible();
      await expect(input).toBeDisabled();
      expect(await input.evaluate(el => el === window.originalPermissionPicker)).toBe(true);
      expect((await table.boundingBox()).y).toBe(initialTop);
      finishReport();
      await expect(input).toBeEnabled();
      await expect(table.getByText(name, { exact: true })).toHaveCount(operation === "add" ? 1 : 0);
    }
  });
}

test("removing a direct role asks first, and a refusal keeps the role and returns focus to its Remove button", async ({ page, api }) => {
  await dashboard(page);
  await action(page, "Permissions");
  const dialog = page.getByRole("dialog", { name: "Permissions", exact: true });
  const role = dialog.getByRole("combobox", { name: "Role for Sam Curator", exact: true });
  const remove = dialog.getByRole("button", { name: "Remove direct role for Sam Curator", exact: true });
  const confirmation = page.locator("dialog.confirmation-dialog");
  const writes = () => api.requests.filter((r) => r.method === "PUT" && r.path.endsWith("/permissions"));
  await expect(remove).toBeEnabled();
  // The keyboard route: Enter opens the question with Cancel focused, and Enter again refuses.
  await remove.focus();
  await page.keyboard.press("Enter");
  await expect(confirmation).toContainText("Remove the direct role for Sam Curator on “Study metadata”?");
  await expect(confirmation.locator('[data-cedar-icon="delete"]')).toHaveCount(1);
  await expect(confirmation.locator('[data-cedar-icon="permissions"]')).toHaveCount(1);
  await expect(confirmation.getByRole("button", { name: "Cancel", exact: true })).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(confirmation).toHaveCount(0);
  await expect(remove).toBeFocused();
  // Escape refuses too, and closes only the question. Space opens it, as Enter does.
  await page.keyboard.press("Space");
  await expect(confirmation).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(confirmation).toHaveCount(0);
  await expect(dialog).toBeVisible();
  await expect(remove).toBeFocused();
  await expect(role).toBeVisible();
  expect(writes()).toEqual([]);
  await remove.click();
  await confirmation.getByRole("button", { name: "Yes", exact: true }).click();
  await expect(role).toHaveCount(0);
  expect(writes().map((r) => r.body)).toEqual([
    { owner: { "@id": "owner" }, userPermissions: [], groupPermissions: [] },
  ]);
});

// Removing a role removes the row whose Remove button had focus.
test("removing a direct role with the keyboard keeps focus in the dialog", async ({ page, api }) => {
  await dashboard(page);
  await action(page, "Permissions");
  const dialog = page.getByRole("dialog", { name: "Permissions", exact: true });
  const remove = dialog.getByRole("button", { name: "Remove direct role for Sam Curator", exact: true });
  await expect(remove).toBeEnabled();
  await remove.focus();
  await page.keyboard.press("Enter");
  const confirmation = page.locator("dialog.confirmation-dialog");
  await expect(confirmation.getByRole("button", { name: "Cancel", exact: true })).toBeFocused();
  await confirmation.getByRole("button", { name: "Yes", exact: true }).focus();
  await page.keyboard.press("Enter");
  await expect(remove).toHaveCount(0);
  await expect.poll(() => focusedControl(page)).toBe('combobox "User or group"');
});

for (const failure of [403, 409, 412, 428, 503, "invalid", "no-revision"]) {
  test(`permissions ${failure} blocks another write until an explicit valid reload`, async ({ page, api }) => {
    let writes = 0;
    let recovered = false;
    await page.route("**/templates/template/permissions", async route => {
      if (route.request().method() === "PUT") {
        writes++;
        if (typeof failure === "number") return route.fulfill({ status: failure, json: { errorMessage: "Permissions rejected" } });
        return route.fulfill({ json: failure === "invalid" ? {} : { owner, userPermissions: [{ user, role: "viewer" }], groupPermissions: [] }, headers: failure === "invalid" ? { ETag: '"bad"' } : {} });
      }
      return route.fulfill({ json: { owner, userPermissions: [], groupPermissions: [] }, headers: { ETag: recovered ? '"fresh"' : '"initial"' } });
    });
    await dashboard(page);
    await action(page, "Permissions");
    const dialog = page.getByRole("dialog", { name: "Permissions", exact: true });
    const input = dialog.getByRole("combobox", { name: "User or group" });
    await input.fill("Sam");
    await page.getByRole("option", { name: "Sam Curator", exact: true }).click();
    await dialog.getByRole("button", { name: "Add", exact: true }).click();
    await expect(dialog.getByRole("alert")).toBeVisible();
    expect(writes).toBe(1);
    const add = dialog.getByRole("button", { name: "Add", exact: true });
    if (await add.count()) await expect(add).toBeDisabled();
    recovered = true;
    await dialog.getByRole("button", { name: "Reload permissions", exact: true }).click();
    await expect(input).toBeEnabled();
    await expect(dialog.getByRole("alert")).toHaveCount(0);
    expect(writes).toBe(1);
  });
}

for (const size of [{ width: 1280, height: 800 }, { width: 375, height: 950 }])
  test(`an owner checkbox takes a press anywhere in its cell at ${size.width} wide`, async ({ page, api }) => {
    await page.setViewportSize(size);
    await page.route("**/templates/template/permissions", route => route.fulfill({
      json: { owner, userPermissions: [{ user, role: "viewer" }], groupPermissions: [{ group, role: "viewer" }] }, headers: { ETag: '"acl"' },
    }));
    await dashboard(page);
    await action(page, "Permissions");
    const dialog = page.getByRole("dialog", { name: "Permissions", exact: true });
    const row = dialog.getByRole("row").filter({ hasText: "Sam Curator" });
    const box = row.getByRole("checkbox");
    await expect(box).toBeEnabled();
    await row.scrollIntoViewIfNeeded();
    const cell = await row.locator(".owner-cell").boundingBox(), drawn = await box.boundingBox();
    expect(Math.min(cell.width, cell.height)).toBeGreaterThanOrEqual(28);
    // The checkbox itself stays small, in the middle of the cell's height. WebKit draws it 12px high.
    expect(drawn.width).toBe(13);
    expect(drawn.height).toBeLessThanOrEqual(13);
    expect(Math.abs(drawn.y + drawn.height / 2 - (cell.y + cell.height / 2))).toBeLessThanOrEqual(1);
    const question = page.locator("dialog.confirmation-dialog");
    // On a phone the cell runs on under the remove button, which takes its own presses.
    for (const [x, y] of [[cell.x + 3, cell.y + 3], [drawn.x + drawn.width + 4, cell.y + cell.height - 3]]) {
      await page.mouse.click(x, y);
      await expect(question).toContainText("Sam Curator");
      await question.getByRole("button", { name: "Cancel", exact: true }).click();
      await expect(question).toHaveCount(0);
      await expect(box).toBeFocused();
      await expect(box).not.toBeChecked();
    }
    // Pressing beside a checkbox that refuses still does nothing.
    const team = await dialog.getByRole("row").filter({ hasText: "Research team" }).locator(".owner-cell").boundingBox();
    await page.mouse.click(team.x + 3, team.y + 3);
    await expect(question).toHaveCount(0);
  });

for (const language of ["en-US", "hu-HU"])
  for (const width of [320, 390, 560])
    test(`on a phone, owner checkboxes and remove buttons line up at ${width} wide (${language})`, async ({ page, api }) => {
      await page.addInitScript((language) => Object.defineProperty(navigator, "languages", { get: () => [language] }), language);
      await page.setViewportSize({ width, height: 950 });
      const long = { "@id": "long", firstName: "Maximiliana-Alexandrina", lastName: "Featherstonehaugh-Cholmondeley" };
      await page.route("**/templates/template/permissions", route => route.fulfill({
        json: { owner, userPermissions: [{ user, role: "viewer" }, { user: long, role: "editor" }], groupPermissions: [{ group, role: "manager" }] }, headers: { ETag: '"acl"' },
      }));
      await page.goto("/dashboard");
      await page.locator(".resource-actions button, [aria-label^='Actions for Study'], [aria-label='Műveletek: Study metadata']").first().click();
      await page.locator(".resource-menu").getByRole("button", { name: /^(Permissions|Jogosultságok)$/ }).click();
      const rows = page.locator("cedar-permissions-dialog .access-row:not(.access-header)");
      await expect(rows).toHaveCount(4);
      const places = await rows.evaluateAll((rows) => rows.map((row) => {
        const box = (selector) => row.querySelector(selector).getBoundingClientRect();
        const [name, type, owner, bin] = [".principal-name", ".type-cell", ".owner-cell input", ".action-cell button"].map(box);
        return { owner: owner.x, bin: bin.x, end: row.getBoundingClientRect().right - bin.right, gap: bin.x - owner.right, clear: name.right <= type.left, wide: row.scrollWidth - row.clientWidth };
      }));
      for (const place of places) {
        expect(Math.abs(place.owner - places[0].owner)).toBeLessThanOrEqual(0.5);
        expect(Math.abs(place.bin - places[0].bin)).toBeLessThanOrEqual(0.5);
        expect(place).toMatchObject({ clear: true, wide: 0 });
        expect(place.gap).toBeGreaterThanOrEqual(7);
        expect(place.end).toBeLessThanOrEqual(13);
      }
      // The remove button takes its own press, and so does the space between it and the checkbox.
      const question = page.locator("dialog.confirmation-dialog");
      await rows.nth(1).locator(".action-cell button").click();
      await expect(question).toContainText(/Remove|eltávolít/i);
    });

/** The dialog's controls in sight that its notice covers, and whether the whole notice is in the window. */
const underNotice = (page) => page.locator("cedar-permissions-dialog .toast").evaluate((toast) => {
  const box = toast.getBoundingClientRect(), body = document.querySelector("cedar-permissions-dialog .permissions-body");
  return {
    whole: box.left >= 0 && box.top >= 0 && box.right <= innerWidth && box.bottom <= innerHeight,
    controls: [...toast.closest("dialog").querySelectorAll("button, input, select, a[href], [tabindex='0']")]
      .filter((control) => !toast.contains(control) && control.checkVisibility())
      .filter((control) => {
        const { left, right, width, ...edges } = control.getBoundingClientRect().toJSON();
        const shown = body.contains(control) ? body.getBoundingClientRect() : { top: 0, bottom: innerHeight };
        const top = Math.max(edges.top, shown.top), bottom = Math.min(edges.bottom, shown.bottom);
        return width && top < bottom && left < box.right && right > box.left && top < box.bottom && bottom > box.top;
      })
      .map((control) => control.getAttribute("aria-label") || control.textContent.trim()),
  };
});
for (const [width, height] of [[1280, 800], [1024, 600], [768, 1024], [390, 844], [375, 667], [844, 390]])
  test(`the notice of a saved role covers no control of the dialog at ${width} by ${height}`, async ({ page, api }) => {
    await page.setViewportSize({ width, height });
    let permissions = { owner, userPermissions: [{ user, role: "viewer" }], groupPermissions: [{ group, role: "viewer" }] };
    await page.route("**/templates/template/permissions", route => {
      if (route.request().method() === "PUT") permissions = { ...permissions, userPermissions: [{ user, role: "editor" }] };
      return route.fulfill({ json: permissions, headers: { ETag: '"acl"' } });
    });
    await dashboard(page);
    await action(page, "Permissions");
    const dialog = page.getByRole("dialog", { name: "Permissions", exact: true });
    await dialog.getByRole("combobox", { name: /Role for Sam/ }).selectOption("editor");
    const notice = dialog.locator(".toast");
    await expect(notice).toContainText("Permissions saved.");
    await expect.poll(() => underNotice(page)).toEqual({ whole: true, controls: [] });
    // Where it covers nothing at the bottom, it stays there. That is beside the dialog in a wide
    // window, and below Done in a small one, whatever is scrolled out of sight behind it.
    if ([1280, 1024].includes(width)) {
      const box = await notice.boundingBox();
      expect(height - box.y - box.height).toBeLessThanOrEqual(24);
      expect(width - box.x - box.width).toBeLessThanOrEqual(24);
    }
    await dialog.getByRole("button", { name: "Done", exact: true }).click();
    await expect(dialog).toHaveCount(0);
  });

test("the notice moves off a dialog that changes height under it", async ({ page, api }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.route("**/templates/template/permissions", route => route.fulfill({
    json: { owner, userPermissions: [{ user, role: route.request().method() === "PUT" ? "editor" : "viewer" }], groupPermissions: [] }, headers: { ETag: '"acl"' },
  }));
  await dashboard(page);
  await action(page, "Permissions");
  const dialog = page.getByRole("dialog", { name: "Permissions", exact: true });
  await dialog.getByRole("combobox", { name: /Role for Sam/ }).selectOption("editor");
  await expect(dialog.locator(".toast")).toBeVisible();
  for (const height of [420, 520, 640]) {
    await page.evaluate((height) => { document.querySelector("cedar-permissions-dialog .permissions-body").style.maxHeight = `${height}px`; }, height);
    await expect.poll(() => underNotice(page)).toEqual({ whole: true, controls: [] });
  }
});

test("an unchanged ACL acknowledgement blocks repeat writes until reload", async ({ page, api }) => {
  let writes = 0;
  await page.route("**/templates/template/permissions", route => {
    if (route.request().method() === "PUT") writes++;
    return route.fulfill({ json: { owner, userPermissions: [{ user, role: "viewer" }], groupPermissions: [] }, headers: { ETag: '"acl"' } });
  });
  await dashboard(page);
  await action(page, "Permissions");
  const dialog = page.getByRole("dialog", { name: "Permissions", exact: true });
  const role = dialog.getByRole("combobox", { name: /Role for Sam/ });
  await role.selectOption("editor");
  await expect(dialog.getByRole("alert")).toBeVisible();
  await expect(role).toBeDisabled();
  expect(writes).toBe(1);
  await dialog.getByRole("button", { name: /Reload/ }).click();
  await expect(role).toBeEnabled();
  await expect(role).toHaveValue("viewer");
  expect(writes).toBe(1);
});

for (const width of [1440, 375]) {
  for (const reader of [false, true]) {
    test(`caller access and role explanations stay readable at ${width} for ${reader ? "reader" : "owner"}`, async ({ page, api }, testInfo) => {
      await page.setViewportSize({ width, height: 950 });
      api.readonly = reader;
      await page.route("**/templates/template/report", route => route.fulfill({
        json: { ...resource, currentUserPermissions: reader
          ? { role: "viewer", owner: false, capabilities: ["readResource"] }
          : resource.currentUserPermissions },
      }));
      await dashboard(page);
      await action(page, "Permissions");
      const dialog = page.getByRole("dialog", { name: "Permissions", exact: true });
      const summary = dialog.locator(".caller-access");
      await expect(summary).toContainText(reader ? "Your role: Viewer." : "You own this resource.");
      await expect(summary).toContainText(reader ? "You cannot change roles on this resource." : "You can change roles on this resource.");
      await expect(dialog.locator(".role-help")).toContainText("can view, edit and delete.");
      await expect(dialog).toContainText("Removing a direct role may leave access from these sources.");
      if (!reader) await expect(dialog).toContainText("You do not need to belong to the group.");
      const bounds = await dialog.boundingBox();
      expect(bounds.x).toBeGreaterThanOrEqual(0);
      expect(bounds.x + bounds.width).toBeLessThanOrEqual(width);
      expect(await dialog.locator(".access-list").evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
      await expect(dialog.getByRole("button", { name: "Done", exact: true })).toBeInViewport();
      expect((await new AxeBuilder({ page }).include("cedar-permissions-dialog").analyze()).violations).toEqual([]);
      await page.screenshot({ path: testInfo.outputPath("permissions.png") });
    });
  }
}

// A narrow layout hides the column headings, so each owner checkbox is labelled Owner, in the
// person's language. A screen reader has the heading, so the label is not read again.
for (const [language, label, menu, actions, title] of [
  ["en-US", "Owner", "Permissions", "Actions for Study metadata", "Permissions"],
  ["hu-HU", "Tulajdonos", "Jogosultságok", "Műveletek: Study metadata", "Jogosultságok"],
])
  test(`the narrow layout labels each owner checkbox once (${language})`, async ({ page, api }) => {
    await page.addInitScript((language) => Object.defineProperty(navigator, "languages", { get: () => [language] }), language);
    await page.setViewportSize({ width: 375, height: 950 });
    await page.goto("/dashboard");
    await page.getByRole("button", { name: actions, exact: true }).click();
    await page.locator(".resource-menu").getByRole("button", { name: menu, exact: true }).click();
    const dialog = page.getByRole("dialog", { name: title, exact: true });
    const cell = dialog.locator('.owner-cell[role="cell"]').first();
    await expect(cell).toBeVisible();
    expect(await cell.evaluate((c) => getComputedStyle(c, "::before").content)).toBe(`"${label}" / ""`);
    const snapshot = await cell.ariaSnapshot();
    expect(snapshot.split("\n")[0]).not.toContain(label);
  });

test("caller summary follows a saved self-demotion and clears after a failed access refresh", async ({ page, api }) => {
  let access = { role: "manager", owner: false, capabilities: ["readResource", "manageGrants"] };
  let failed = false;
  await page.route("**/templates/template/report", route => route.fulfill(failed
    ? { status: 503, json: { errorMessage: "Access report unavailable" } }
    : { json: { ...resource, currentUserPermissions: access } }));
  await page.route("**/templates/template/permissions", route => {
    if (route.request().method() === "PUT") {
      access = { role: "viewer", owner: false, capabilities: ["readResource"] };
      return route.fulfill({ json: { ...route.request().postDataJSON(), owner: user }, headers: { ETag: '"changed"' } });
    }
    return route.fulfill({ json: { owner: user, userPermissions: [{ user: owner, role: "manager" }], groupPermissions: [] }, headers: { ETag: '"initial"' } });
  });
  await dashboard(page);
  await action(page, "Permissions");
  const dialog = page.getByRole("dialog", { name: "Permissions", exact: true });
  await expect(dialog.locator(".caller-access")).toContainText("Your role: Manager.");
  await dialog.getByRole("combobox", { name: "Role for Alex Researcher" }).selectOption("viewer");
  await expect(dialog.locator(".caller-access")).toContainText("Your role: Viewer. You cannot change roles on this resource.");
  await expect(dialog.getByRole("combobox", { name: "User or group" })).toHaveCount(0);
  await dialog.getByRole("button", { name: "Done", exact: true }).click();
  failed = true;
  await action(page, "Permissions");
  await expect(dialog.getByRole("alert")).toBeVisible();
  await expect(dialog.locator(".caller-access")).toHaveCount(0);
});
