import { comparePixels } from "./browser-tags.mjs";
import { test, expect } from "./fixtures.mjs";
import AxeBuilder from "@axe-core/playwright";

test("rapid group selection clears the search without losing the selected group", async ({ page, api }) => {
  await page.setViewportSize({ width: 375, height: 1000 });
  await page.goto("/groups");
  await page.getByRole("tab", { name: "Delete group", exact: true }).click();
  const panel = page.getByRole("tabpanel", { name: "Delete group", exact: true });
  const search = panel.getByRole("combobox", { name: "Group name", exact: true });
  await search.focus();
  // Reproduce both input events before Angular paints either query value. The ordinary
  // keyboard path below caught this intermittently when the full suite ran in parallel.
  await search.evaluate(input => {
    input.value = "Research";
    input.dispatchEvent(new Event("input", { bubbles: true }));
    input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
  });
  await expect(panel.getByLabel("Name", { exact: true })).toHaveValue("Research team");
  await expect(search).toBeEnabled();
  await expect(search).toHaveValue("");
  expect(api.requests.filter(r => r.method !== "GET")).toEqual([]);
});

for (const width of [1440, 375]) {
  test(`Delete group reviews saved details and confirms deletion at ${width}`, async ({ page, api }) => {
    await page.setViewportSize({ width, height: 1000 });
    await page.goto("/groups");
    const manage = page.getByRole("tab", { name: "Manage groups", exact: true });
    const remove = page.getByRole("tab", { name: "Delete group", exact: true });
    await remove.click();
    const panel = page.getByRole("tabpanel", { name: "Delete group", exact: true });
    const search = panel.getByRole("combobox", { name: "Group name", exact: true });
    await search.fill("Research");
    await search.press("Enter");
    const name = panel.getByLabel("Name", { exact: true });
    await expect(name).toHaveValue("Research team");
    await expect(name).toHaveAttribute("readonly", "");
    await expect(panel.getByLabel("Description", { exact: true })).toHaveAttribute("readonly", "");
    await expect(panel.getByRole("button", { name: "Save", exact: true })).toHaveCount(0);
    await expect(panel.locator(".groups-members-section")).toHaveCount(0);
    const section = await panel.locator(".groups-create-card").boundingBox();
    const nameLabel = await panel.locator('label[for="group-name"]').boundingBox();
    const tabs = await page.locator(".groups-tabs").boundingBox();
    const details = await panel.locator(".groups-details-form").boundingBox();
    const card = await panel.locator(".groups-created-group").boundingBox();
    const input = await search.boundingBox();
    const binIcon = await panel.locator(".groups-delete-button cedar-icon").boundingBox();
    expect(nameLabel.y - section.y - section.height).toBe(8);
    expect(section.y - tabs.y - tabs.height).toBe(0);
    expect(card.y + card.height - details.y - details.height).toBe(9);
    expect(Math.abs(input.x + input.width - binIcon.x - binIcon.width)).toBeLessThanOrEqual(1);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    // Loading disables the picker and can clear WebKit focus. Capture a known state.
    await expect(search).toBeEnabled();
    await expect(search).toHaveValue("");
    await search.focus();
    await expect(search).toBeFocused();
    await page.mouse.move(0, 0);
    if (comparePixels())
      await expect(page.locator(".groups-content")).toHaveScreenshot(`groups-delete-${width}.png`);
    expect((await new AxeBuilder({ page }).include("#groups-page").withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"]).analyze()).violations).toEqual([]);

    await manage.click();
    await expect(page.getByRole("button", { name: "Delete group", exact: true })).toHaveCount(0);
    await page.getByLabel("Name", { exact: true }).fill("Unsaved name");
    await remove.click();
    await expect(name).toHaveValue("Research team");
    await name.press("Enter");
    expect(api.requests.filter(r => r.method !== "GET")).toEqual([]);
    await manage.click();
    await expect(page.getByLabel("Name", { exact: true })).toHaveValue("Unsaved name");
    await remove.click();
    const bin = panel.getByRole("button", { name: "Delete group", exact: true });
    await bin.click();
    const confirmation = page.locator("dialog.confirmation-dialog");
    await expect(confirmation).toContainText("Delete group “Research team”?");
    await confirmation.getByRole("button", { name: "Cancel", exact: true }).click();
    await expect(name).toHaveValue("Research team");
    expect(api.requests.filter(r => r.method !== "GET")).toEqual([]);
    await bin.click();
    await confirmation.getByRole("button", { name: "Yes", exact: true }).click();
    await expect(panel.locator(".groups-selected")).toHaveCount(0);
    await expect(page.locator(".groups-announcement")).toHaveText("Group deleted.");
    expect(api.requests.filter(r => r.method !== "GET")).toEqual([
      expect.objectContaining({ method: "DELETE", path: "/api/group/groups/team", revision: '"fixture-revision"' }),
    ]);
  });
}

for (const specialGroup of [false, true]) {
  test(`Delete group hides the bin for ${specialGroup ? "built-in groups" : "ordinary members"}`, async ({ page, api }) => {
    api.members[0].administrator = false;
    if (specialGroup) await page.route("**/api/group/groups/team", route => route.fulfill({
      json: { "@id": "team", "schema:name": "Research team", specialGroup: true },
      headers: { ETag: '"fixture-revision"' },
    }));
    await page.goto("/groups");
    await page.getByRole("tab", { name: "Delete group", exact: true }).click();
    const search = page.getByRole("combobox", { name: "Group name", exact: true });
    await search.fill("Research");
    await search.press("Enter");
    await expect(page.getByLabel("Name", { exact: true })).toHaveValue(specialGroup ? "Everyone" : "Research team");
    await expect(page.getByRole("button", { name: "Delete group", exact: true })).toHaveCount(0);
    expect(api.requests.filter(r => r.method !== "GET")).toEqual([]);
  });
}

// A member who is not an administrator reads the details in read-only fields, so a name wider than
// its field can still be focused, scrolled and selected. Typing changes nothing. A read-only field
// has no caret in Chromium or WebKit: Tab selects the whole name, WebKit and Firefox then scroll to
// its end, and Chromium scrolls with the arrow keys. The user keeps pressing the Right arrow until
// the end of the name shows.
test("a member can scroll and select a long group name without editing it", async ({ page, api }) => {
  api.members[0].administrator = false;
  const long = "Research team for coastal specimen collection 432b52ff-7061-4ae9-9d1c-0123456789ab";
  await page.route("**/api/group/groups/team", route => route.fulfill({
    json: { "@id": "team", "schema:name": long, "schema:description": "Shared study metadata" },
    headers: { ETag: '"fixture-revision"' },
  }));
  await page.setViewportSize({ width: 375, height: 1000 });
  await page.goto("/groups");
  const search = page.getByRole("combobox", { name: "Find a group", exact: true });
  await search.fill("Research");
  await search.press("Enter");
  const name = page.getByLabel("Name", { exact: true });
  await expect(name).toHaveValue(long);
  for (const field of [name, page.getByLabel("Description", { exact: true })]) {
    await expect(field).toBeEnabled();
    await expect(field).not.toBeEditable();
  }
  const shows = (part) => name.evaluate((input, part) =>
    part === "start" ? input.scrollLeft === 0 : input.scrollLeft + input.clientWidth >= input.scrollWidth - 1, part);
  expect(await shows("start")).toBe(true);
  expect(await shows("end")).toBe(false);
  await search.focus();
  await page.keyboard.press("Tab");
  await expect(name).toBeFocused();
  expect(await name.evaluate(input => input.value.slice(input.selectionStart, input.selectionEnd))).toBe(long);
  await expect.poll(async () => {
    if (await shows("end")) return true;
    await page.keyboard.press("ArrowRight");
    return shows("end");
  }, { intervals: [100] }).toBe(true);
  await page.keyboard.type("x");
  await expect(name).toHaveValue(long);
  expect(api.requests.filter(r => r.method !== "GET")).toEqual([]);
});

test("returning to Create group waits for the complete group without shifting the tabs", async ({
  page,
  api,
}) => {
  await page.goto("/groups");
  const create = page.getByRole("tab", { name: "Create group", exact: true });
  const manage = page.getByRole("tab", { name: "Manage groups", exact: true });
  await create.click();
  await page.getByLabel("Group name", { exact: true }).fill("Research team");
  await page.getByRole("button", { name: "Create group", exact: true }).click();
  await expect(page.locator(".groups-member-row")).toHaveCount(2);
  await page.getByRole("button", { name: "Dismiss notification" }).click();
  await manage.click();
  const panel = await page.locator("#manage-groups-panel").elementHandle();
  const top = (await manage.boundingBox()).y;
  let releaseDetail, releaseRoster, detailStarted, rosterStarted;
  const detailGate = new Promise((resolve) => {
    releaseDetail = resolve;
  });
  const rosterGate = new Promise((resolve) => {
    releaseRoster = resolve;
  });
  const detailRequest = new Promise((resolve) => {
    detailStarted = resolve;
  });
  const rosterRequest = new Promise((resolve) => {
    rosterStarted = resolve;
  });
  await page.route("**/api/group/groups/team", async (route) => {
    detailStarted();
    await detailGate;
    await route.fallback();
  });
  await page.route("**/api/group/groups/team/users", async (route) => {
    rosterStarted();
    await rosterGate;
    await route.fallback();
  });
  const expectStable = async () => {
    await expect(manage).toHaveAttribute("aria-selected", "true");
    await expect(create).toBeDisabled();
    expect(await panel.evaluate((el) => el.isConnected)).toBe(true);
    expect((await manage.boundingBox()).y).toBe(top);
    await expect(page.locator("#create-group-panel")).toHaveCount(0);
    await expect(page.getByText("Loading…", { exact: true })).toHaveCount(0);
  };
  await create.click();
  await detailRequest;
  await expectStable();
  releaseDetail();
  await rosterRequest;
  await expectStable();
  releaseRoster();
  await expect(create).toHaveAttribute("aria-selected", "true");
  await expect(create).toBeEnabled();
  await expect(page.locator(".groups-member-row")).toHaveCount(2);
  await expect(
    page.getByRole("button", { name: "Save", exact: true }),
  ).toBeEnabled();
  expect((await manage.boundingBox()).y).toBe(top);
});

for (const width of [1440, 375]) {
  test(`every group tab places its heading where Manage groups does at ${width}`, async ({ page, api }) => {
    await page.setViewportSize({ width, height: 1000 });
    await page.goto("/groups");
    const placements = {};
    for (const name of ["Manage groups", "Create group", "Delete group"]) {
      await page.getByRole("tab", { name, exact: true }).click();
      const heading = page.getByRole("tabpanel", { name, exact: true }).getByRole("heading", { level: 2 });
      await expect(heading).toBeVisible();
      placements[name] = await heading.evaluate((h2) => {
        const tabs = document.querySelector(".groups-tabs").getBoundingClientRect();
        const box = h2.getBoundingClientRect();
        const style = getComputedStyle(h2);
        return { x: box.x, top: box.y - tabs.bottom, size: style.fontSize, weight: style.fontWeight };
      });
    }
    expect(placements["Create group"]).toEqual(placements["Manage groups"]);
    expect(placements["Delete group"]).toEqual(placements["Manage groups"]);
    // A section heading's size, as the Permissions dialog gives its sections; not the larger form heading.
    expect(placements["Manage groups"].size).toBe("18px");
  });
}

for (const failure of [403, 409, 412, 428, 503, "invalid", "no-revision"]) {
  test(`group details ${failure} preserve edits and recover through reload`, async ({ page, api }) => {
    let writes = 0;
    await page.route("**/api/group/groups/team", async route => {
      if (route.request().method() === "PUT") {
        writes++;
        if (typeof failure === "number") return route.fulfill({ status: failure, json: { errorMessage: "Group rejected" } });
        return route.fulfill({ json: failure === "invalid" ? {} : { "@id": "team", "schema:name": "Edited" }, headers: failure === "invalid" ? { ETag: '"bad"' } : {} });
      }
      return route.fulfill({ json: { "@id": "team", "schema:name": "Research team" }, headers: { ETag: '"group"' } });
    });
    await page.goto("/groups");
    const search = page.getByRole("combobox", { name: "Find a group", exact: true });
    await search.fill("Research"); await search.press("Enter");
    const name = page.getByLabel("Name", { exact: true });
    await name.fill("Edited");
    const save = page.getByRole("button", { name: "Save", exact: true });
    await save.click();
    await expect(page.getByRole("alert")).toBeVisible();
    await expect(name).toHaveValue("Edited");
    await expect(save).toBeDisabled();
    expect(writes).toBe(1);
    await page.getByRole("button", { name: "Reload group", exact: true }).click();
    await expect(save).toBeEnabled();
    await expect(name).toHaveValue(failure === "no-revision" ? "Research team" : "Edited");
    await expect(page.getByRole("alert")).toHaveCount(0);
  });
}

test("uncertain group creation requires directory recovery and preserves the entered name", async ({ page, api }) => {
  let writes = 0;
  await page.route("**/api/group/groups", async route => {
    if (route.request().method() !== "POST") return route.fallback();
    writes++;
    return route.fulfill({ status: 503, json: { errorMessage: "Response unavailable" } });
  });
  await page.goto("/groups");
  await page.getByRole("tab", { name: "Create group", exact: true }).click();
  const name = page.getByLabel("Group name", { exact: true });
  await name.fill("New team");
  const create = page.getByRole("button", { name: "Create group", exact: true });
  await create.click();
  await expect(create).toBeDisabled();
  await expect(name).toHaveValue("New team");
  await page.getByRole("button", { name: "Reload groups", exact: true }).click();
  await expect(create).toBeEnabled();
  await expect(name).toHaveValue("New team");
  expect(writes).toBe(1);
});

test("an externally deleted created group does not trap the Create tab", async ({ page, api }) => {
  await page.goto("/groups");
  const createTab = page.getByRole("tab", { name: "Create group", exact: true });
  await createTab.click();
  await page.getByLabel("Group name", { exact: true }).fill("Research team");
  await page.getByRole("button", { name: "Create group", exact: true }).click();
  await expect(page.getByLabel("Name", { exact: true })).toHaveValue("Research team");
  await page.getByRole("tab", { name: "Manage groups", exact: true }).click();
  const creation = api.requests.find(r => r.method === "POST" && r.path.endsWith("/groups"));
  expect(creation).toBeTruthy();
  await page.route("**/api/group/groups/*", route => route.request().method() === "GET" ? route.fulfill({ status: 404, json: { message: "Group deleted" } }) : route.fallback());
  await createTab.click();
  await expect(createTab).toHaveAttribute("aria-selected", "true");
  await expect(page.getByRole("alert")).toContainText("Group deleted");
  await expect(page.getByLabel("Group name", { exact: true })).toBeEnabled();
  await page.getByLabel("Group name", { exact: true }).fill("Replacement group");
  await expect(page.getByRole("button", { name: "Create group", exact: true })).toBeEnabled();
});

test("recovering a group conflict keeps the draft and refreshes the save revision", async ({ page, api }) => {
  let conflict = false;
  const revisions = [];
  await page.route("**/api/group/groups/team", route => {
    if (route.request().method() === "PUT") {
      revisions.push(route.request().headers()["if-match"]);
      if (!conflict) {
        conflict = true;
        return route.fulfill({ status: 412, json: { message: "Changed elsewhere" } });
      }
      return route.fulfill({ json: { "@id": "team", ...route.request().postDataJSON() }, headers: { ETag: '"saved"' } });
    }
    return route.fulfill({ json: { "@id": "team", "schema:name": conflict ? "Server name" : "Research team", "schema:description": conflict ? "Server description" : "Original" }, headers: { ETag: conflict ? '"fresh"' : '"old"' } });
  });
  await page.goto("/groups");
  const search = page.getByRole("combobox", { name: "Find a group", exact: true });
  await search.fill("Research"); await search.press("Enter");
  const name = page.getByLabel("Name", { exact: true });
  await name.fill("My unsaved name");
  const save = page.getByRole("button", { name: "Save", exact: true });
  await save.click(); await expect(save).toBeDisabled();
  await page.getByRole("button", { name: "Reload group", exact: true }).click();
  await expect(name).toHaveValue("My unsaved name");
  await expect(page.getByLabel("Description", { exact: true })).toHaveValue("Server description");
  await expect(save).toBeEnabled(); await save.click();
  await expect(page.locator(".groups-announcement")).toContainText("saved");
  expect(revisions).toEqual(['"old"', '"fresh"']);
});

// The tab row is one Tab stop, the selected tab, and only that tab names a panel, the one shown.
test("the group tabs are one Tab stop, and the arrow keys move between them and open them", async ({
  page,
  api,
}) => {
  await page.goto("/groups");
  const tab = (name) => page.getByRole("tab", { name, exact: true });
  const [manage, create, remove] = [tab("Manage groups"), tab("Create group"), tab("Delete group")];
  const opened = async (selected, panel) => {
    await expect(selected).toBeFocused();
    await expect(selected).toHaveAttribute("aria-selected", "true");
    await expect(selected).toHaveAttribute("tabindex", "0");
    await expect(selected).toHaveAttribute("aria-controls", panel);
    await expect(page.locator(`#${panel}`)).toBeVisible();
    for (const other of [manage, create, remove].filter((t) => t !== selected)) {
      await expect(other).toHaveAttribute("tabindex", "-1");
      await expect(other).not.toHaveAttribute("aria-controls");
    }
  };
  await manage.focus();
  await opened(manage, "manage-groups-panel");
  await page.keyboard.press("ArrowRight");
  await opened(create, "create-group-panel");
  await page.keyboard.press("End");
  await opened(remove, "delete-group-panel");
  await page.keyboard.press("ArrowRight");
  await opened(manage, "manage-groups-panel");
  await page.keyboard.press("ArrowLeft");
  await opened(remove, "delete-group-panel");
  await page.keyboard.press("Home");
  await opened(manage, "manage-groups-panel");
  await page.keyboard.press("Tab");
  expect(await page.evaluate(() => document.activeElement.getAttribute("role"))).not.toBe("tab");
});

// The administrator heading stands over the column of checkboxes it names, and a page shorter than
// the window fills the space below the top bar without scrolling.
test("the administrator heading stands over its column, and a short Groups page does not scroll", async ({ page, api }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/groups");
  const find = page.getByRole("combobox", { name: "Find a group", exact: true });
  await find.fill("Research");
  await find.press("Enter");
  await expect(page.locator(".groups-member-row")).toHaveCount(2);
  const heading = await page.locator(".groups-member-list-header span").boundingBox();
  for (const control of await page.locator(".groups-member-row .groups-admin-control").all()) {
    const column = await control.boundingBox();
    expect(column.x).toBeCloseTo(heading.x, 1);
    expect(column.width).toBeCloseTo(heading.width, 1);
  }
  expect(await page.evaluate(() => document.scrollingElement.scrollHeight)).toBe(900);
});

// On a narrow screen the administrator column is narrower than its heading, which in Hungarian is one
// long word. The heading ends where the column ends and stays inside the list.
for (const [language, find] of [["en", "Find a group"], ["hu", null]])
  for (const width of [320, 375])
    test(`the administrator heading ends where its column ends at ${width} in ${language}`, async ({ page, api }) => {
      if (language === "hu")
        await page.addInitScript(() => Object.defineProperty(navigator, "languages", { get: () => ["hu-HU"] }));
      await page.setViewportSize({ width, height: 900 });
      await page.goto("/groups");
      const search = find
        ? page.getByRole("combobox", { name: find, exact: true })
        : page.locator("#group-search-picker").getByRole("combobox");
      await search.fill("Research");
      await search.press("Enter");
      await expect(page.locator(".groups-member-row")).toHaveCount(2);
      const header = await page.locator(".groups-member-list-header").boundingBox();
      const heading = await page.locator(".groups-member-list-header span").boundingBox();
      for (const control of await page.locator(".groups-member-row .groups-admin-control").all()) {
        const column = await control.boundingBox();
        expect(heading.x + heading.width).toBeCloseTo(column.x + column.width, 1);
      }
      expect(heading.x).toBeGreaterThan(header.x);
      expect(await page.locator(".groups-member-list-header span").evaluate((span) => span.scrollWidth <= span.clientWidth)).toBe(true);
    });
