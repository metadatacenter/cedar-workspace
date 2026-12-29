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
    const table = dialog.getByRole("table", { name: "Owner and roles" });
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
      // The next name can be typed while this is saved, and nothing else can change until it is.
      await expect(input).toBeEnabled();
      await expect(dialog.getByRole("button", { name: "Add", exact: true })).toBeDisabled();
      expect((await table.boundingBox()).y).toBe(initialTop);
      finishWrite();
      await expect.poll(() => !!finishReport).toBe(true);
      await expect(input).toBeVisible();
      await expect(dialog.getByRole("button", { name: "Done", exact: true })).toBeDisabled();
      expect(await input.evaluate(el => el === window.originalPermissionPicker)).toBe(true);
      expect((await table.boundingBox()).y).toBe(initialTop);
      finishReport();
      await expect(dialog.getByRole("button", { name: "Done", exact: true })).toBeEnabled();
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

test("the notice keeps its size and covers no control wherever the dialog is scrolled to", async ({ page, api }) => {
  await page.setViewportSize({ width: 390, height: 700 });
  await page.route("**/templates/template/permissions", route => route.fulfill({
    json: { owner, userPermissions: [{ user, role: route.request().method() === "PUT" ? "editor" : "viewer" }], groupPermissions: [{ group, role: "viewer" }] }, headers: { ETag: '"acl"' },
  }));
  await dashboard(page);
  await action(page, "Permissions");
  const dialog = page.getByRole("dialog", { name: "Permissions", exact: true });
  await dialog.getByRole("combobox", { name: /Role for Sam/ }).selectOption("editor");
  const notice = dialog.locator(".toast");
  await notice.hover();
  const { height } = await notice.boundingBox();
  expect(height).toBeLessThan(80);
  const places = new Set();
  for (let scrolled = 0; scrolled <= 320; scrolled += 40) {
    await page.evaluate((top) => {
      document.querySelector("cedar-permissions-dialog .permissions-body").scrollTop = top;
      dispatchEvent(new Event("resize"));
    }, scrolled);
    expect(await underNotice(page), `scrolled by ${scrolled}`).toEqual({ whole: true, controls: [] });
    expect((await notice.boundingBox()).height, `scrolled by ${scrolled}`).toBe(height);
    places.add(await notice.evaluate((toast) => toast.style.top ? "between" : "at an end"));
  }
  expect([...places], "both ends were taken at least once").toContain("between");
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
      await expect(dialog).toContainText("Access can also come through groups, including Everyone.");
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
  const confirmation = page.locator("dialog.confirmation-dialog");
  await expect(confirmation).toContainText("Change your own role on “Study metadata” to Viewer? You may not be able to change it back.");
  await confirmation.getByRole("button", { name: "Yes", exact: true }).click();
  await expect(dialog.locator(".caller-access")).toContainText("Your role: Viewer. You cannot change roles on this resource.");
  await expect(dialog.getByRole("combobox", { name: "User or group" })).toHaveCount(0);
  await dialog.getByRole("button", { name: "Done", exact: true }).click();
  failed = true;
  await action(page, "Permissions");
  await expect(dialog.getByRole("alert")).toBeVisible();
  await expect(dialog.locator(".caller-access")).toHaveCount(0);
});

/** Serve the permissions of the first template, keep what is saved, and hold each save or read that `hold` names. */
async function serve(page, permissions, { hold = {}, more = [] } = {}) {
  const known = [owner, user, group, ...more];
  const principal = (id) => known.find((p) => p["@id"] === id);
  let revision = 0;
  await page.route("**/templates/template/permissions", async (route) => {
    const method = route.request().method();
    if (method === "PUT") {
      const sent = route.request().postDataJSON();
      permissions = {
        owner: permissions.owner,
        userPermissions: sent.userPermissions.map((g) => ({ role: g.role, user: principal(g.user["@id"]) })),
        groupPermissions: sent.groupPermissions.map((g) => ({ role: g.role, group: principal(g.group["@id"]) })),
      };
      revision++;
    }
    await hold[method];
    await route.fulfill({ json: permissions, headers: { ETag: `"acl-${revision}"` } });
  });
}
const held = () => { let release; const until = new Promise((resolve) => { release = resolve; }); return { until, release }; };
async function openPermissions(page, name = resource["schema:name"]) {
  if (name === resource["schema:name"]) await dashboard(page);
  else await page.goto("/dashboard");
  await page.getByRole("button", { name: "Actions for " + name }).click();
  await page.locator(".resource-menu").getByRole("button", { name: "Permissions", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Permissions", exact: true });
  const question = page.locator("dialog.confirmation-dialog");
  const button = (name) => dialog.getByRole("button", { name, exact: true });
  return {
    dialog, question, done: button("Done"), close: button("Close permissions"), add: button("Add"),
    box: dialog.getByRole("combobox", { name: "User or group" }),
    role: (name) => dialog.getByRole("combobox", { name: "Role for " + name, exact: true }),
    row: (name) => dialog.locator(".access-row:not(.access-header)").filter({ hasText: name }),
    answer: (name) => question.getByRole("button", { name, exact: true }).click(),
    async pick(name) { await this.box.fill(name); await page.getByRole("option", { name, exact: true }).click(); },
  };
}

for (const way of ["Done", "Close", "Escape"])
  test(`closing with ${way} asks first when someone chosen has not been added`, async ({ page, api }) => {
    await serve(page, { owner, userPermissions: [], groupPermissions: [] });
    const on = await openPermissions(page);
    const leave = () => way === "Escape" ? page.keyboard.press("Escape") : (way === "Done" ? on.done : on.close).click();
    await on.pick("Sam Curator");
    await on.dialog.locator("#share-role").selectOption("editor");
    await leave();
    await expect(on.question).toContainText("Close without adding Sam Curator as Editor?");
    await on.answer("Cancel");
    await expect(on.box).toHaveValue("Sam Curator");
    await expect(on.dialog.getByRole("listbox")).toHaveCount(0);
    await expect(on.dialog.locator("#share-role")).toHaveValue("editor");
    await leave();
    await on.answer("Yes");
    await expect(on.dialog).toHaveCount(0);
    expect(api.requests.filter((r) => r.method === "PUT")).toEqual([]);
  });

for (const press of ["Enter", "Add"])
  test(`the next name typed while an addition is saved is kept whole, after ${press}`, async ({ page, api }) => {
    const save = held();
    await serve(page, { owner, userPermissions: [], groupPermissions: [] }, { hold: { PUT: save.until } });
    const on = await openPermissions(page);
    await on.pick("Sam Curator");
    await expect(on.add).toBeEnabled();
    if (press === "Enter") await on.box.press("Enter");
    else await on.add.click();
    await expect(on.done).toBeDisabled();
    await expect(on.dialog.locator("p.options, [role=listbox]")).toHaveCount(0);
    await page.keyboard.type("Rese");
    save.release();
    await page.keyboard.type("arch");
    await expect(on.role("Sam Curator")).toHaveValue("viewer");
    await expect(on.box).toHaveValue("Research");
    await page.getByRole("option", { name: "Research team (Group)", exact: true }).click();
    await on.add.click();
    await expect(on.role("Research team")).toHaveValue("viewer");
    await expect(on.box).toHaveValue("");
    await expect(on.box).toBeFocused();
  });

test("the help of an owner checkbox or Remove button never takes a press meant for another control", async ({ page, api }) => {
  await serve(page, { owner, userPermissions: [{ user, role: "viewer" }], groupPermissions: [{ group, role: "viewer" }] });
  const on = await openPermissions(page);
  const tip = page.getByRole("tooltip");
  const overTo = async (control) => {
    const box = await control.boundingBox();
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2, { steps: 6 });
  };
  await expect(on.role("Sam Curator")).toBeEnabled();
  for (const [part, words] of [[".owner-cell", "Make this user the owner"], [".action-cell button", "Remove direct role"]]) {
    await on.row("Sam Curator").locator(part).hover();
    await expect(tip).toHaveText(words);
    await expect(tip).toBeInViewport({ ratio: 1 });
    // Every control in sight still takes a press at its middle while the help shows.
    expect(await page.evaluate(() => [...document.querySelectorAll("cedar-permissions-dialog dialog :is(button, input, select):not(:disabled)")].filter((control) => {
      const { left, top, width, height } = control.getBoundingClientRect();
      const hit = document.elementFromPoint(left + width / 2, top + height / 2);
      return hit?.closest(".workspace-tooltip");
    }).map((control) => control.getAttribute("aria-label") || control.textContent.trim()))).toEqual([]);
    await page.mouse.move(2, 2);
    await expect(tip).toHaveCount(0);
  }
  await on.row("Sam Curator").locator(".owner-cell").hover();
  await expect(tip).toBeVisible();
  await overTo(on.done);
  await page.mouse.down();
  await page.mouse.up();
  await expect(on.dialog).toHaveCount(0);
});

test("removing one's own role says so, and ends on Workspace when no access is left", async ({ page, api }) => {
  let gone = false;
  const manager = { role: "manager", owner: false, capabilities: ["readResource", "manageGrants"] };
  await page.route("**/templates/template/report", (route) => route.fulfill(gone
    ? { status: 403, json: { message: "You do not have the required capability on the resource" } }
    : { json: { ...resource, currentUserPermissions: manager } }));
  await serve(page, { owner: user, userPermissions: [{ user: owner, role: "manager" }], groupPermissions: [] });
  const on = await openPermissions(page);
  await on.row("Alex Researcher").locator(".owner-cell").hover();
  await expect(page.getByRole("tooltip")).toHaveText("Only the owner can transfer ownership.");
  await on.dialog.getByRole("button", { name: "Remove direct role for Alex Researcher" }).click();
  await expect(on.question).toContainText("Remove your own direct role on “Study metadata”? You may lose access to it.");
  gone = true;
  await on.answer("Yes");
  await expect(on.dialog).toHaveCount(0);
  await expect(page.locator(".toast")).toContainText("Permissions saved. You no longer have access to “Study metadata”.");
  await expect(page.locator(".toast.warns")).toHaveCount(0);
});

test("a slow save shows the role being saved and says that it is saving", async ({ page, api }) => {
  const save = held();
  await serve(page, { owner, userPermissions: [{ user, role: "viewer" }], groupPermissions: [] }, { hold: { PUT: save.until } });
  const on = await openPermissions(page);
  const saving = on.dialog.getByText("Saving…", { exact: true });
  await expect(on.role("Sam Curator")).toBeEnabled();
  await expect(saving).toHaveCount(0);
  const before = await on.dialog.boundingBox(), button = await on.done.boundingBox();
  await on.role("Sam Curator").focus();
  await on.role("Sam Curator").selectOption("manager");
  await expect(saving).toBeVisible();
  await expect(on.role("Sam Curator")).toHaveValue("manager");
  await expect(on.done).toBeDisabled();
  expect([await on.dialog.boundingBox(), await on.done.boundingBox()]).toEqual([before, button]);
  save.release();
  await expect(saving).toHaveCount(0);
  await expect(on.role("Sam Curator")).toHaveValue("manager");
  await expect(on.role("Sam Curator")).toBeFocused();
});

for (const way of ["Done", "Close", "Escape"])
  test(`${way} closes the dialog while the permissions are still being read`, async ({ page, api }) => {
    const read = held();
    await serve(page, { owner, userPermissions: [], groupPermissions: [] }, { hold: { GET: read.until } });
    const on = await openPermissions(page);
    await expect(on.dialog.locator("p", { hasText: "Loading…" })).toBeVisible();
    if (way === "Escape") await page.keyboard.press("Escape");
    else await (way === "Done" ? on.done : on.close).click();
    await expect(on.dialog).toHaveCount(0);
    read.release();
  });

const long = "Baseline questionnaire for participants enrolled at the northern and southern coordinating centres during the winter season 2026";
for (const [width, height] of [[1280, 800], [390, 844], [320, 256]])
  test(`a long title and a refused change leave every part of the dialog in reach at ${width} by ${height}`, async ({ page, api }) => {
    await page.setViewportSize({ width, height });
    const named = { ...resource, "schema:name": long, "pav:version": "2.0.0", "bibo:status": "bibo:draft" };
    await page.route(/\/(search|contents)\?/, (route) => route.fulfill({
      json: { resources: [named], totalCount: 1, pathInfo: [{ ...resource, "@id": "home", resourceType: "folder", "schema:name": "home" }] },
    }));
    await page.route("**/templates/template/report", (route) => route.fulfill({ json: named }));
    await page.route("**/templates/template/permissions", (route) => route.request().method() === "PUT"
      ? route.fulfill({ status: 412, json: { message: "Changed" } })
      : route.fulfill({ json: { owner, userPermissions: [{ user, role: "viewer" }], groupPermissions: [] }, headers: { ETag: '"acl"' } }));
    const on = await openPermissions(page, long);
    await expect(on.role("Sam Curator")).toBeEnabled();
    await on.role("Sam Curator").selectOption("editor");
    const alert = on.dialog.getByRole("alert");
    await expect(alert).toContainText("These permissions changed since they were read. Reload permissions, then try again.");
    await expect(alert).toContainText("Not saved: Set Sam Curator to Editor.");
    const layout = await on.dialog.evaluate((dialog) => {
      const box = (query) => dialog.querySelector(query).getBoundingClientRect();
      const [first, second] = [...dialog.querySelectorAll(".alert p")].map((p) => p.getBoundingClientRect());
      const reload = box(".alert button"), done = box("footer button"), body = dialog.querySelector(".permissions-body");
      return {
        stacked: second.top >= first.bottom && Math.abs(first.left - second.left) < 1,
        apart: reload.left >= first.right || reload.top >= second.bottom,
        inside: done.bottom <= dialog.getBoundingClientRect().bottom || dialog.scrollHeight > dialog.clientHeight,
        view: Math.min(body.clientHeight, innerHeight), sideways: dialog.scrollWidth - dialog.clientWidth,
      };
    });
    expect(layout).toMatchObject({ stacked: true, apart: true, inside: true, sideways: 0 });
    expect(layout.view).toBeGreaterThan(200);
    await on.done.scrollIntoViewIfNeeded();
    await expect(on.done).toBeInViewport({ ratio: 1 });
    if (width === 1280) {
      await on.dialog.locator(".resource-name").hover();
      await expect(page.getByRole("tooltip")).toHaveText(long);
    }
    await expect(on.dialog.locator(".resource-type")).toHaveText(/^\s*template\s+·\s+2\.0\.0\s+·\s+Draft\s*$/i);
  });

for (const [width, height] of [[1280, 700], [390, 844]])
  test(`someone just added is in sight, with the field for the next one, at ${width} by ${height}`, async ({ page, api }) => {
    await page.setViewportSize({ width, height });
    const more = Array.from({ length: 9 }, (_, i) => ({ "@id": "p" + i, firstName: "Person", lastName: String(i + 1) }));
    await serve(page, { owner, userPermissions: more.map((user) => ({ user, role: "viewer" })), groupPermissions: [] }, { more });
    const on = await openPermissions(page);
    await on.pick("Sam Curator");
    await on.add.click();
    await expect(on.role("Sam Curator")).toBeVisible();
    await expect(on.row("Sam Curator")).toBeInViewport({ ratio: 0.9 });
    await expect(on.box).toBeInViewport({ ratio: 1 });
    // The list is in order of name, with the owner first.
    const names = await on.dialog.locator(".access-row:not(.access-header) .principal-name").allInnerTexts();
    expect(names.map((name) => name.trim())).toEqual(["Alex Researcher", ...more.map((p) => `Person ${p.lastName}`), "Sam Curator"]);
  });

for (const [width, height] of [[1440, 900], [375, 812]])
  test(`roles from folders are listed with the folder they come from at ${width} wide`, async ({ page, api }) => {
    await page.setViewportSize({ width, height });
    const folder = (id, name, more) => ({ "@id": id, resourceType: "folder", "schema:name": name, activeUserCanRead: true, ...more });
    await serve(page, { owner, userPermissions: [{ user, role: "viewer" }], groupPermissions: [] });
    const asked = [];
    await page.route("**/folders/*/permissions", (route) => {
      const id = new URL(route.request().url()).pathname.split("/").at(-2);
      asked.push(id);
      return route.fulfill({
        headers: { ETag: '"folder"' },
        json: { owner, userPermissions: [{ user, role: "manager" }], groupPermissions: id === "trials" ? [{ group, role: "editor" }] : [] },
      });
    });
    await page.route("**/templates/template/report", (route) =>
      route.fulfill({
        json: {
          ...resource,
          pathInfo: [
            folder("root", "/", { isRoot: true, isSystem: true, activeUserCanRead: false }),
            folder("closed", "Somebody's Home", { activeUserCanRead: false }),
            folder("studies", "Studies"), folder("trials", "Trials"), resource,
          ],
        },
      }));
    const on = await openPermissions(page);
    const inherited = on.dialog.locator(".access-row.inherited");
    await expect(inherited).toHaveCount(2);
    // The same person's own role stays beside the stronger one, and can still be changed.
    await expect(on.role("Sam Curator")).toHaveValue("viewer");
    const cells = await inherited.evaluateAll((rows) => rows.map((row) =>
      [".principal-name", ".inherited-from", ".type-cell", ".role-cell"].map((cell) => row.querySelector(cell).textContent.trim())));
    expect(cells).toEqual([["Research team", "From Trials", "Group", "Editor"], ["Sam Curator", "From Trials", "User", "Manager"]]);
    await expect(inherited.locator("button, select, input")).toHaveCount(0);
    await expect(on.dialog).toContainText("A role from a folder is changed on that folder.");
    await expect(on.dialog).toContainText("This resource is in a folder you cannot open. Roles from that folder are not shown.");
    expect(asked.sort()).toEqual(["studies", "trials"]);
    // The role is in line with those above it, and nothing is wider than the list.
    const centre = (box) => Math.round(box.x + box.width / 2);
    if (width > 600)
      expect(Math.abs(centre(await inherited.last().locator(".readonly-role-text").boundingBox()) - centre(await on.role("Sam Curator").boundingBox()))).toBeLessThan(3);
    expect(await on.dialog.locator(".access-list").evaluate((list) => list.scrollWidth - list.clientWidth)).toBeLessThanOrEqual(0);
    expect((await new AxeBuilder({ page }).include("cedar-permissions-dialog").analyze()).violations).toEqual([]);
  });

for (const way of ["Done", "Close", "Escape"])
  test(`${way} closes the dialog once a save has gone ten seconds without an answer`, async ({ page, api }) => {
    await page.clock.install();
    const save = held();
    await serve(page, { owner, userPermissions: [{ user, role: "viewer" }], groupPermissions: [] }, { hold: { PUT: save.until } });
    const on = await openPermissions(page);
    await on.role("Sam Curator").selectOption("manager");
    await expect(on.done).toBeDisabled();
    await page.clock.runFor(10_500);
    await expect(on.dialog.locator(".saving")).toHaveText("Still saving. You can close this and check the change later.");
    await expect(on.done).toBeEnabled();
    if (way === "Escape") await page.keyboard.press("Escape");
    else await (way === "Done" ? on.done : on.close).click();
    await expect(on.dialog).toHaveCount(0);
    await expect(page.locator(".toast")).toContainText("A change to “Study metadata” was still being saved. Open its permissions again to check it.");
    // It is not shown as done.
    await expect(page.locator(".toast.warns")).toHaveCount(1);
    await expect(page.locator('.toast [data-cedar-icon="check"]')).toHaveCount(0);
    expect((await new AxeBuilder({ page }).include(".toast").analyze()).violations).toEqual([]);
    save.release();
  });

test("a resource deleted meanwhile is said to be gone, in the page's words", async ({ page, api }) => {
  await page.route("**/templates/template/permissions", (route) =>
    route.fulfill({ status: 404, json: { errorKey: "nodeNotFound", message: "The resource can not be found by id" } }));
  const on = await openPermissions(page);
  await expect(on.dialog.getByRole("alert")).toContainText("This resource was not found. It may have been deleted.");
  await expect(on.dialog.getByRole("alert")).not.toContainText("can not be found by id");
});

test("a person is found by their names in another order", async ({ page, api }) => {
  await serve(page, { owner, userPermissions: [], groupPermissions: [] });
  const on = await openPermissions(page);
  await on.box.fill("curator, sam");
  await expect(on.dialog.locator("cedar-group-picker").getByRole("option")).toHaveText(["Sam Curator"]);
});

const crowd = (count) =>
  Array.from({ length: count }, (_, i) => ({ "@id": "p" + i, firstName: "Person", lastName: String(i + 1).padStart(2, "0") }));
for (const [width, height] of [[1280, 800], [390, 844], [320, 640]])
  test(`a long list of roles is searched by name at ${width} wide`, async ({ page, api }) => {
    await page.setViewportSize({ width, height });
    const more = crowd(14);
    await serve(page, { owner, userPermissions: more.map((user) => ({ user, role: "viewer" })), groupPermissions: [] }, { more });
    const on = await openPermissions(page);
    const search = on.dialog.getByRole("textbox", { name: "Search this list", exact: true });
    const names = on.dialog.locator(".access-row:not(.access-header) .principal-name");
    await expect(names).toHaveCount(15);
    await search.scrollIntoViewIfNeeded();
    const list = await on.dialog.locator(".access-list").boundingBox();
    const box = await search.boundingBox();
    expect(box.x).toBeGreaterThanOrEqual(list.x);
    expect(box.x + box.width).toBeLessThanOrEqual(list.x + list.width);
    expect(box.width).toBeGreaterThan(200);
    await search.fill("12 per");
    await expect(names).toHaveText(["Person 12"]);
    await expect(on.dialog.getByRole("status").filter({ hasText: "Owner and roles: 1 of 15" })).toHaveCount(1);
    await search.fill("alex");
    await expect(names).toHaveText(["Alex Researcher"]);
    await search.fill("nobody");
    await expect(names).toHaveCount(0);
    await expect(on.dialog.locator(".no-matches")).toHaveText("No matches found.");
    // Someone added whom the search would hide ends it, and comes into sight where the window has room
    // for the row and the field for the next name.
    await on.pick("Sam Curator");
    await on.add.click();
    await expect(on.row("Sam Curator")).toBeVisible();
    if (width > 320) await expect(on.row("Sam Curator")).toBeInViewport({ ratio: 0.9 });
    await expect(search).toHaveValue("");
    await expect(names).toHaveCount(16);
  });

test("a list of ten people offers no search, and a search stays while it is used", async ({ page, api }) => {
  await serve(page, { owner, userPermissions: crowd(9).map((user) => ({ user, role: "viewer" })), groupPermissions: [] }, { more: crowd(9) });
  const on = await openPermissions(page);
  await expect(on.dialog.locator(".access-row:not(.access-header)")).toHaveCount(10);
  await expect(on.dialog.getByRole("textbox", { name: "Search this list" })).toHaveCount(0);
  await expect(on.dialog.locator(".access-header")).not.toHaveClass(/searches/);
});
