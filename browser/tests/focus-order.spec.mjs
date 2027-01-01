import { test, expect, resource } from "./fixtures.mjs";
import { focusedControl, tabSequence } from "./focus.mjs";

// Keep this application-order test inside the document. Playwright Firefox cannot reliably
// Tab out to browser chrome and back (microsoft/playwright#39268, reproduced on plain HTML).
// The end marker is a test-host stop; restarting at the non-tabbable start marker tests the
// remaining application order without pretending to verify the browser toolbar.
test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    document.addEventListener("DOMContentLoaded", () => {
      for (const position of ["start", "end"]) {
        const marker = document.createElement("span");
        marker.dataset.testTabBoundary = position;
        marker.tabIndex = position === "start" ? -1 : 0;
        marker.setAttribute("aria-label", "Test host boundary");
        marker.style.cssText =
          "position:fixed;left:0;top:0;width:1px;height:1px;";
        if (position === "start") document.body.prepend(marker);
        else document.body.append(marker);
      }
    });
  });
});

/** Tab from where focus is until it comes back round, naming each stop once. */
async function cycle(page) {
  const stops = await tabSequence(page, 1);
  while (stops.length < 80) {
    stops.push(...(await tabSequence(page, 1)));
    if (stops.at(-1) === stops[0]) return stops.slice(0, -1);
  }
  throw new Error("focus never came back round: " + stops.join(", "));
}

async function loaded(page, address) {
  await page.goto(address);
  await expect(page.locator("main").first()).toBeVisible();
  await expect(page.getByText("Loading…", { exact: true })).toHaveCount(0);
  await expect(page.locator('[aria-busy="true"]')).toHaveCount(0);
  await page.locator('[data-test-tab-boundary="start"]').focus();
}

const header = [
  'button "Collapse navigation"',
  'link "CEDAR Workspace"',
  'textbox "Search workspace"',
  'button "Search"',
  'summary "User menu"',
  'summary "Actions menu"',
  'button "Collapse information"',
];
const navigation = [
  'button "New"',
  'link "Home"',
  'link "Shared with Me"',
  'link "Shared with Everyone"',
  'link "Community Folders"',
];
const toolbar = [
  'link "My workspace"',
  'button "Refresh workspace"',
  'button "Type"',
  'button "Last modified"',
  'combobox "Version"',
  'button "More filters"',
  'button "List view"',
  'button "Grid view"',
];

test("the dashboard's Tab order in grid view runs header, navigation, toolbar, then each card", async ({
  page,
  api,
}) => {
  await loaded(page, "/dashboard");
  expect(await cycle(page)).toEqual([
    ...header,
    ...navigation,
    ...toolbar,
    'button "Sort options"',
    'row "1.0.0 Draft Study metadata Preview Study metadata Template · 1 day ago Populate template Actions for Study metadata"',
    'button "Preview Study metadata"',
    'link "Populate template"',
    'button "Actions for Study metadata"',
    "(page)",
  ]);
});

test("the dashboard's Tab order in list view reaches the column sorts and each row's controls", async ({
  page,
  api,
}) => {
  await loaded(page, "/dashboard?view=list");
  expect(await cycle(page)).toEqual([
    ...header,
    ...navigation,
    ...toolbar,
    'button "Name"',
    'button "Last modified"',
    'button "Sort options"',
    'row "Template Study metadata 1 day ago 1.0.0 Draft Populate template Preview Study metadata Actions for Study metadata"',
    'link "Study metadata"',
    'link "Populate template"',
    'button "Preview Study metadata"',
    'button "Actions for Study metadata"',
    "(page)",
  ]);
});

test("with an item selected, Tab goes on from its row into the Information panel", async ({
  page,
  api,
}) => {
  await loaded(page, "/dashboard?view=list");
  await page.getByRole("row", { name: /^Template Study metadata/ }).click();
  await expect(
    page
      .getByRole("complementary", { name: "Resource information" })
      .getByRole("heading"),
  ).toHaveText("Study metadata");
  expect(await cycle(page)).toEqual([
    'link "Study metadata"',
    'link "Populate template"',
    'button "Preview Study metadata"',
    'button "Actions for Study metadata"',
    // The tab row is one Tab stop, the selected tab. The arrow keys reach the others.
    'tab "Details"',
    'button "Permissions"',
    'link "template"',
    'button "Preview Study metadata"',
    'button "Copy identifier"',
    'textbox "Description"',
    "(page)",
    ...header,
    ...navigation,
    ...toolbar.slice(0, -2),
    'button "Move (1)"',
    'button "Delete (1)"',
    ...toolbar.slice(-2),
    'button "Name"',
    'button "Last modified"',
    'button "Sort options"',
    'row "Template Study metadata 1 day ago 1.0.0 Draft Populate template Preview Study metadata Actions for Study metadata"',
  ]);
});

test("an open header menu takes Tab through its links before the next control", async ({
  page,
  api,
}) => {
  await loaded(page, "/dashboard");
  await page.getByRole("textbox", { name: "Search workspace" }).focus();
  expect(await tabSequence(page, 2)).toEqual([
    'button "Search"',
    'summary "User menu"',
  ]);
  await page.keyboard.press("Enter");
  expect(await tabSequence(page, 4)).toEqual([
    'link "Profile"',
    'link "Settings"',
    'link "Logout"',
    'summary "Actions menu"',
  ]);
  // Tab past its last link closed it.
  await expect(page.locator(".header-menu").first()).not.toHaveAttribute(
    "open",
  );
});

for (const route of ["dashboard", "groups"])
  test(`on ${route}, Tab out of a header menu closes it, and moving within it does not`, async ({
    page,
    api,
  }) => {
    await loaded(page, "/" + route);
    const menu = (name) =>
      page
        .locator(".header-menu")
        .filter({ has: page.locator(`summary[aria-label="${name}"]`) });
    const user = menu("User menu");
    const actions = menu("Actions menu");
    await page.locator('summary[aria-label="User menu"]').focus();
    await page.keyboard.press("Enter");
    await expect(user).toHaveAttribute("open");
    expect(await tabSequence(page, 2)).toEqual([
      'link "Profile"',
      'link "Settings"',
    ]);
    expect(await tabSequence(page, 2, "Shift+Tab")).toEqual([
      'link "Profile"',
      'summary "User menu"',
    ]);
    await expect(user).toHaveAttribute("open");
    expect(await tabSequence(page, 1, "Shift+Tab")).toEqual([
      'button "Search"',
    ]);
    await expect(user).not.toHaveAttribute("open");
    await expect.poll(() => focusedControl(page)).toBe('button "Search"');

    await page.locator('summary[aria-label="Actions menu"]').focus();
    await page.keyboard.press("Enter");
    await expect(actions).toHaveAttribute("open");
    expect(await tabSequence(page, 5)).toEqual([
      'link "Groups"',
      'link "Categories"',
      'link "Privacy"',
      'link "Help"',
      'link "About"',
    ]);
    await expect(actions).toHaveAttribute("open");
    const next =
      route === "dashboard"
        ? 'button "Collapse information"'
        : `${route === "groups" ? "button" : "link"} "Back to Workspace"`;
    expect(await tabSequence(page, 1)).toEqual([next]);
    await expect(actions).not.toHaveAttribute("open");
    await expect.poll(() => focusedControl(page)).toBe(next);
  });

test("Tab out of the New menu closes it, and moving within it does not", async ({
  page,
  api,
}) => {
  await loaded(page, "/dashboard");
  const menu = page.locator(".new-menu");
  await page.getByRole("button", { name: "New", exact: true }).focus();
  await page.keyboard.press("Enter");
  await expect(menu).toHaveAttribute("open");
  expect(await tabSequence(page, 5)).toEqual([
    'button "Folder"',
    'link "Template"',
    'link "Element"',
    'link "Field"',
    'link "Value constraint"',
  ]);
  await expect(menu).toHaveAttribute("open");
  expect(await tabSequence(page, 1)).toEqual(['link "Home"']);
  await expect(menu).not.toHaveAttribute("open");
  await expect.poll(() => focusedControl(page)).toBe('link "Home"');
  await page.getByRole("button", { name: "New", exact: true }).focus();
  await page.keyboard.press("Enter");
  await expect(menu).toHaveAttribute("open");
  expect(await tabSequence(page, 1, "Shift+Tab")).toEqual([
    'button "Collapse information"',
  ]);
  await expect(menu).not.toHaveAttribute("open");
});

test("Groups' Tab order runs header, the way back, the tabs, then the selected group", async ({
  page,
  api,
}) => {
  const top = [
    'link "CEDAR Workspace"',
    'textbox "Search workspace"',
    'button "Search"',
    'summary "User menu"',
    'summary "Actions menu"',
    // A button, since the page asks first when there is something to lose.
    'button "Back to Workspace"',
    // The tab row is one Tab stop, the selected tab. The arrow keys reach the others.
    'tab "Manage groups"',
  ];
  await loaded(page, "/groups");
  expect(await cycle(page)).toEqual([
    ...top,
    'combobox "Find a group"',
    "(page)",
  ]);
  const find = page.getByRole("combobox", {
    name: "Find a group",
    exact: true,
  });
  await find.fill("Research");
  await find.press("Enter");
  await expect(page.getByLabel("Name", { exact: true })).toHaveValue(
    "Research team",
  );
  await find.focus();
  expect(await cycle(page)).toEqual([
    'textbox "Name"',
    'textbox "Description"',
    // Save takes no focus until something has changed.
    'button "Delete group"',
    'combobox "Add a member"',
    'checkbox "Alex Researcher is a Group Administrator"',
    'button "Remove Alex Researcher from the group"',
    'checkbox "Sam Curator is a Group Administrator"',
    'button "Remove Sam Curator from the group"',
    "(page)",
    ...top,
    'combobox "Find a group"',
  ]);
  await page.getByRole("tab", { name: "Create group", exact: true }).click();
  await expect(page.getByLabel("Group name", { exact: true })).toBeVisible();
  expect(await tabSequence(page, 1)).toEqual([
    'textbox "Group name"',
  ]);
  await page.getByRole("tab", { name: "Delete group", exact: true }).click();
  await expect(
    page.getByRole("button", { name: "Delete group", exact: true }),
  ).toBeVisible();
  expect(await tabSequence(page, 5)).toEqual([
    'combobox "Group name"',
    'textbox "Name"',
    'textbox "Description"',
    'button "Delete group"',
    "(page)",
  ]);
});

test("Profile's Tab order runs the way back, the copy buttons, the key form and the examples", async ({
  page,
  api,
}) => {
  await loaded(page, "/profile");
  expect(await cycle(page)).toEqual([
    'link "Back to Workspace"',
    'button "Copy First name"',
    'button "Copy Last name"',
    'button "Copy Email"',
    'button "Copy UUID"',
    'button "Copy @id"',
    'button "Copy Home folder id"',
    'button "Copy Encoded home folder id"',
    'textbox "New key description (optional)"',
    'button "New key"',
    'button "Copy example: List your home folder contents"',
    'button "Copy example: List resources shared with you"',
    'button "Copy example: Retrieve a template"',
    'button "Copy example: Create a template"',
    'button "Copy example: Update a template (use the ETag returned by GET)"',
    'button "Copy example: Get metadata based on a template"',
    "(page)",
  ]);
});

for (const address of ["/settings", "/privacy"])
  test(`${address.slice(1)} has one control, the way back`, async ({
    page,
    api,
  }) => {
    await loaded(page, address);
    expect(await cycle(page)).toEqual(['link "Back to Workspace"', "(page)"]);
  });

const archive = {
  ...resource,
  "@id": "archive",
  resourceType: "folder",
  "schema:name": "Archive",
  currentUserPermissions: {
    capabilities: ["readResource", "moveIntoFolder", "copyIntoFolder"],
  },
};
const records = ["a", "b", "c"].map((id) => ({
  ...resource,
  "@id": id,
  resourceType: "instance",
  "schema:name": `Record ${id}`,
}));
const row = (id) =>
  `row "Instance Record ${id} 1 day ago Preview Record ${id} Actions for Record ${id}"`;

/**
 * Home lists records a, b and c, after the Archive folder when `folder` is set. Deleting a record
 * or moving it into Archive takes it out of the listing.
 */
async function records3(
  page,
  { folder = false, address = "/dashboard?view=list" } = {},
) {
  const gone = new Set();
  await page.route("**/api/resource/**", (route) => {
    const request = route.request(),
      url = new URL(request.url()),
      path = url.pathname;
    if (path.endsWith("/move-resource-to-folder")) {
      gone.add(request.postDataJSON()["@id"]);
      return route.fulfill({ json: {} });
    }
    if (request.method() === "DELETE") {
      gone.add(path.split("/").at(-1));
      return route.fulfill({ status: 204 });
    }
    if (path.endsWith("/contents")) {
      const id = path.split("/").at(-2);
      const resources =
        id !== "home"
          ? []
          : url.searchParams.get("resource_types") === "folder"
            ? [archive]
            : [
                ...(folder ? [archive] : []),
                ...records.filter((r) => !gone.has(r["@id"])),
              ];
      return route.fulfill({
        json: { resources, totalCount: resources.length, pathInfo: [] },
      });
    }
    if (path.endsWith("/folders/archive"))
      return route.fulfill({ json: archive, headers: { ETag: '"archive"' } });
    const r = records.find((r) => path.split("/").includes(r["@id"]));
    return r
      ? route.fulfill({
          json: {
            ...r,
            pathInfo: [{ "@id": "home", resourceType: "folder" }, r],
          },
          headers: { ETag: `"${r["@id"]}"` },
        })
      : route.fallback();
  });
  await loaded(page, address);
}

/** Choose `name` from the menu of the record `id` by keyboard, as from its focused row. */
async function command(page, id, name) {
  await page
    .getByRole("row", { name: new RegExp(`^Instance Record ${id} `) })
    .focus();
  await page.keyboard.press("Tab");
  await page.keyboard.press("Tab");
  await page.keyboard.press("Tab");
  expect(await focusedControl(page)).toBe(`button "Actions for Record ${id}"`);
  await page.keyboard.press("Enter");
  await page
    .locator(".resource-menu")
    .getByRole("button", { name, exact: true })
    .focus();
  await page.keyboard.press("Enter");
  return page.getByRole("dialog");
}

test("deleting the focused item moves focus to the row in its place, the last row, then Refresh", async ({
  page,
  api,
}) => {
  await records3(page);
  for (const [id, next] of [
    ["b", row("c")],
    ["c", row("a")],
    ["a", 'button "Refresh workspace"'],
  ]) {
    const dialog = await command(page, id, "Delete");
    await dialog
      .getByRole("button", { name: "Delete", exact: true })
      .focus();
    await page.keyboard.press("Enter");
    await expect(
      page.getByRole("row", { name: new RegExp(`^Instance Record ${id} `) }),
    ).toHaveCount(0);
    await expect.poll(() => focusedControl(page)).toBe(next);
  }
});

test("deleting the focused item from the selection bin moves focus to the row in its place", async ({
  page,
  api,
}) => {
  await records3(page);
  await page
    .getByRole("row", { name: new RegExp("^Instance Record b ") })
    .click();
  await page.getByRole("button", { name: "Delete (1)", exact: true }).click();
  await page
    .getByRole("dialog")
    .getByRole("button", { name: "Delete", exact: true })
    .click();
  await expect(
    page.getByRole("row", { name: /^Instance Record b / }),
  ).toHaveCount(0);
  await expect.poll(() => focusedControl(page)).toBe(row("c"));
});

test("moving the focused item moves focus to the row in its place", async ({
  page,
  api,
}) => {
  await records3(page, { folder: true });
  const dialog = await command(page, "b", "Move");
  await dialog.getByRole("button", { name: "Archive" }).click();
  await expect(dialog.locator(".folder-scroll")).toHaveAttribute(
    "aria-busy",
    "false",
  );
  await dialog.getByRole("button", { name: "Move", exact: true }).click();
  await expect(
    page.getByRole("row", { name: /^Instance Record b / }),
  ).toHaveCount(0);
  await expect.poll(() => focusedControl(page)).toBe(row("c"));
});

/**
 * The rows Tab stops at, by the record each shows: the one row whose tabindex is 0. The page draws
 * the stop again after focus moves, so a test polls for it.
 */
const tabStops = (page) =>
  page
    .locator(".explorer-item")
    .evaluateAll((rows) =>
      rows
        .filter((row) => row.tabIndex === 0)
        .map((row) => row.dataset.resourceId),
    );

test("the list is one Tab stop: Tab reaches one row and its controls, and the arrow keys the others", async ({
  page,
  api,
}) => {
  await records3(page);
  await expect.poll(() => tabStops(page)).toEqual(["a"]);
  // The column sorts stay Tab stops, and Tab goes on from them to the first row.
  await page.getByRole("button", { name: "Name", exact: true }).focus();
  expect(await tabSequence(page, 7)).toEqual([
    'button "Last modified"',
    'button "Sort options"',
    row("a"),
    'link "Record a"',
    'button "Preview Record a"',
    'button "Actions for Record a"',
    // No other row and none of its controls takes Tab, and nothing follows the listing here.
    "(page)",
  ]);
  // An arrow key moves to the next row and selects it, as before, and Tab then stops there.
  await page.locator('[data-resource-id="a"]').focus();
  await page.keyboard.press("ArrowDown");
  expect(await focusedControl(page)).toBe(row("b"));
  await expect(page.locator('[data-resource-id="b"]')).toHaveAttribute(
    "aria-selected",
    "true",
  );
  await expect(page.locator('[data-resource-id="a"]')).toHaveAttribute(
    "aria-selected",
    "false",
  );
  await expect.poll(() => tabStops(page)).toEqual(["b"]);
  expect(await tabSequence(page, 3)).toEqual([
    'link "Record b"',
    'button "Preview Record b"',
    'button "Actions for Record b"',
  ]);
  expect(await tabSequence(page, 4, "Shift+Tab")).toEqual([
    'button "Preview Record b"',
    'link "Record b"',
    row("b"),
    'button "Sort options"',
  ]);
  // The row that last held focus stays the stop, so Tab comes back to it.
  expect(await tabSequence(page, 1)).toEqual([row("b")]);
  await page.keyboard.press("End");
  expect(await focusedControl(page)).toBe(row("c"));
  await page.keyboard.press("Home");
  expect(await focusedControl(page)).toBe(row("a"));
  await expect.poll(() => tabStops(page)).toEqual(["a"]);
});

// As in the multi-select pattern of WAI-ARIA, Ctrl or Cmd with an arrow key moves focus alone, so
// that a selection can skip rows, and Ctrl or Cmd with Space adds the focused row or takes it out.
// So does Space alone after such a move, because macOS keeps Cmd+Space for Spotlight and may keep
// Ctrl+Space for switching input sources.
test("Ctrl or Cmd moves focus without selecting, Space then chooses the row, and Escape clears", async ({
  page,
  api,
}) => {
  await records3(page);
  const selected = async () => {
    const result = [];
    for (const id of ["a", "b", "c"])
      if ((await page.locator(`[data-resource-id="${id}"]`).getAttribute("aria-selected")) === "true")
        result.push(id);
    return result;
  };
  await page.locator('[data-resource-id="a"]').focus();
  await page.keyboard.press("Space");
  await expect.poll(selected).toEqual(["a"]);
  await page.keyboard.press("ControlOrMeta+ArrowDown");
  await expect.poll(() => focusedControl(page)).toBe(row("b"));
  await page.keyboard.press("ControlOrMeta+ArrowDown");
  await expect.poll(() => focusedControl(page)).toBe(row("c"));
  await expect.poll(selected).toEqual(["a"]);
  await page.keyboard.press("Space");
  await expect.poll(selected).toEqual(["a", "c"]);
  await page.keyboard.press("ControlOrMeta+Home");
  await expect.poll(() => focusedControl(page)).toBe(row("a"));
  await page.keyboard.press("ControlOrMeta+Space");
  await expect.poll(selected).toEqual(["c"]);
  await page.keyboard.press("Space");
  await expect.poll(selected).toEqual(["a", "c"]);
  await page.keyboard.press("Space");
  await expect.poll(selected).toEqual(["c"]);
  // The list's rows sit one above another, so Left and Right do nothing.
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("ArrowLeft");
  expect(await focusedControl(page)).toBe(row("a"));
  await expect.poll(selected).toEqual(["c"]);
  // An arrow key alone selects again, and Space after it chooses only the focused row.
  await page.keyboard.press("ArrowDown");
  await expect.poll(selected).toEqual(["b"]);
  await page.keyboard.press("ControlOrMeta+ArrowDown");
  await page.keyboard.press("ArrowUp");
  await expect.poll(selected).toEqual(["b"]);
  await page.keyboard.press("Space");
  await expect.poll(selected).toEqual(["b"]);
  await page.keyboard.press("Escape");
  await expect.poll(selected).toEqual([]);
  expect(await focusedControl(page)).toBe(row("b"));
});

// A cut item stays dimmed and named as cut until a paste moves it or Escape cancels the cut.
test("Ctrl or Cmd+X marks the cut rows until Escape cancels the cut", async ({ page, api }) => {
  await records3(page);
  const a = page.locator('[data-resource-id="a"]'),
    b = page.locator('[data-resource-id="b"]');
  await a.focus();
  await page.keyboard.press("Space");
  await page.keyboard.press("Shift+ArrowDown");
  await expect(b).toHaveAttribute("aria-selected", "true");
  await expect(a.locator(".resource-icon")).toHaveCSS("opacity", "1");
  await page.keyboard.press("ControlOrMeta+x");
  for (const cut of [a, b]) {
    await expect(cut).toHaveClass(/explorer-cut/);
    await expect(cut.locator(".resource-icon")).toHaveCSS("opacity", "0.45");
  }
  await expect(page.getByRole("row", { name: /^Instance Record a \(Cut\) / })).toBeVisible();
  await expect(page.locator('[data-resource-id="c"]')).not.toHaveClass(/explorer-cut/);
  await page.keyboard.press("Escape");
  await expect(page.locator(".explorer-cut")).toHaveCount(0);
  await expect(b).toHaveAttribute("aria-selected", "false");
  expect(await focusedControl(page)).toBe(row("b"));
});

test("the grid of cards is one Tab stop too, and a pointer press on a card's control moves it there", async ({
  page,
  api,
}) => {
  await records3(page, { address: "/dashboard" });
  const card = (id) =>
    `row "Record ${id} Preview Record ${id} Instance · 1 day ago Actions for Record ${id}"`;
  await expect.poll(() => tabStops(page)).toEqual(["a"]);
  await page.getByRole("button", { name: "Sort options", exact: true }).focus();
  expect(await tabSequence(page, 4)).toEqual([
    card("a"),
    'button "Preview Record a"',
    'button "Actions for Record a"',
    "(page)",
  ]);
  await page.locator('[data-resource-id="a"]').focus();
  await page.keyboard.press("ArrowRight");
  expect(await focusedControl(page)).toBe(card("b"));
  await expect.poll(() => tabStops(page)).toEqual(["b"]);
  // A press on a control in another card focuses it, and Tab goes on within that card.
  const actionsC = page.getByRole("button", { name: "Actions for Record c", exact: true });
  const resourceMenu = page.locator(".resource-menu");
  await actionsC.click();
  await expect(resourceMenu).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(resourceMenu).toHaveCount(0);
  await expect(actionsC).toHaveAttribute("aria-expanded", "false");
  await expect.poll(() => focusedControl(page)).toBe('button "Actions for Record c"');
  await expect.poll(() => tabStops(page)).toEqual(["c"]);
  expect(await tabSequence(page, 2, "Shift+Tab")).toEqual([
    'button "Preview Record c"',
    card("c"),
  ]);
});

test("Tab enters the listing at the selected row when no row has held focus", async ({
  page,
  api,
}) => {
  // An editor's way back names the artifact to select again.
  await records3(page, { address: "/dashboard?view=list&selected=b" });
  await expect(page.locator('[data-resource-id="b"]')).toHaveAttribute(
    "aria-selected",
    "true",
  );
  await expect.poll(() => tabStops(page)).toEqual(["b"]);
  await page.getByRole("button", { name: "Sort options", exact: true }).focus();
  expect(await tabSequence(page, 1)).toEqual([row("b")]);
});

test("Tab leaves an open resource menu for the control after the listing, and Shift+Tab for its button", async ({
  page,
  api,
}) => {
  await records3(page);
  const trigger = page.getByRole("button", {
    name: "Actions for Record b",
    exact: true,
  });
  const menu = page.locator(".resource-menu");
  // The selected record's details follow the listing.
  await page.getByRole("row", { name: /^Instance Record b / }).click();
  await expect(
    page
      .getByRole("complementary", { name: "Resource information" })
      .getByRole("heading"),
  ).toHaveText("Record b");
  await trigger.focus();
  await page.keyboard.press("Enter");
  await expect.poll(() => focusedControl(page)).toBe('button "Open"');
  expect(await tabSequence(page, 7)).toEqual([
    'button "Permissions"',
    'button "Copy"',
    'button "Download"',
    'button "Move"',
    'button "Rename"',
    'button "Delete"',
    'button "Enable OpenView"',
  ]);
  await expect(menu).toBeVisible();
  // Focus leaving the menu closes it, and stays where Tab put it. The listing is one Tab stop, so
  // that is past the rows that follow.
  expect(await tabSequence(page, 1)).toEqual(['tab "Details"']);
  await expect(menu).toHaveCount(0);
  await expect(trigger).toHaveAttribute("aria-expanded", "false");
  await expect.poll(() => focusedControl(page)).toBe('tab "Details"');
  await trigger.focus();
  await page.keyboard.press("Enter");
  await expect.poll(() => focusedControl(page)).toBe('button "Open"');
  // The button that opened the menu counts as part of it.
  expect(await tabSequence(page, 1, "Shift+Tab")).toEqual([
    'button "Actions for Record b"',
  ]);
  await expect(menu).toBeVisible();
  expect(await tabSequence(page, 1, "Shift+Tab")).toEqual([
    'button "Preview Record b"',
  ]);
  await expect(menu).toHaveCount(0);
  await expect
    .poll(() => focusedControl(page))
    .toBe('button "Preview Record b"');
});

const pages = Array.from({ length: 120 }, (_, index) => ({
  ...resource,
  "@id": `item-${index + 1}`,
  resourceType: "instance",
  "schema:name": `Record ${index + 1}`,
}));

test("a page button keeps focus through loading, and the last page hands it to Previous", async ({
  page,
  api,
}) => {
  await page.route("**/api/resource/folders/home/contents?**", (route) => {
    const offset = Number(
      new URL(route.request().url()).searchParams.get("offset") || 0,
    );
    return route.fulfill({
      json: {
        resources: pages.slice(offset, offset + 50),
        totalCount: pages.length,
        pathInfo: [],
      },
    });
  });
  await loaded(page, "/dashboard?view=list");
  const footer = page.locator(".paging > span:not(.sr-only)");
  const next = page.getByRole("button", { name: "Next", exact: true });
  await next.focus();
  await page.keyboard.press("Enter");
  await expect(footer).toHaveText("Displaying 51–100 of 120");
  // The route changes the offset before the new listing arrives. The footer can therefore
  // name page two while its request still disables Next; wait for page two's actual rows.
  await expect(page.locator('[data-resource-id="item-51"]')).toBeVisible();
  await expect(next).toBeEnabled();
  await expect.poll(() => focusedControl(page)).toBe('button "Next"');
  await page.keyboard.press("Enter");
  await expect(footer).toHaveText("Displaying 101–120 of 120");
  await expect(page.locator('[data-resource-id="item-101"]')).toBeVisible();
  await expect(next).toBeDisabled();
  await expect.poll(() => focusedControl(page)).toBe('button "Previous"');
});

test("clearing a filter moves focus to its chip, and clearing them all to the first chip", async ({
  page,
  api,
}) => {
  await loaded(page, "/dashboard?resource_types=folder&modified=week");
  await page
    .getByRole("button", { name: "Clear type filter", exact: true })
    .focus();
  await page.keyboard.press("Enter");
  await expect(page).not.toHaveURL(/resource_types/);
  await expect.poll(() => focusedControl(page)).toBe('button "Type"');
  await page
    .getByRole("button", { name: "Clear last modified filter", exact: true })
    .focus();
  await page.keyboard.press("Enter");
  await expect(page).not.toHaveURL(/modified=/);
  await expect.poll(() => focusedControl(page)).toBe('button "Last modified"');
  await page.goto("/dashboard?resource_types=folder&modified=week");
  await page
    .getByRole("button", { name: "Clear filters", exact: true })
    .focus();
  await page.keyboard.press("Enter");
  await expect(page).not.toHaveURL(/resource_types|modified=/);
  await expect.poll(() => focusedControl(page)).toBe('button "Type"');
});

test("dismissing a notification or an error returns focus to where it came from", async ({
  page,
  api,
}) => {
  await loaded(page, "/dashboard?view=list");
  const toggle = page.getByRole("button", {
    name: "Collapse information",
    exact: true,
  });
  await page
    .getByRole("button", { name: "Actions for Study metadata", exact: true })
    .click();
  await page
    .locator(".resource-menu")
    .getByRole("button", { name: "Rename", exact: true })
    .click();
  await page.getByLabel("Name", { exact: true }).fill("Renamed");
  await page
    .getByRole("dialog")
    .getByRole("button", { name: "Rename", exact: true })
    .click();
  await expect(page.locator(".toast")).toContainText("Saved.");
  await toggle.focus();
  expect(await tabSequence(page, 1)).toEqual(['button "Dismiss notification"']);
  await page.keyboard.press("Enter");
  await expect(page.locator(".toast")).toHaveCount(0);
  await expect
    .poll(() => focusedControl(page))
    .toBe('button "Collapse information"');

  await page.route("**/api/resource/folders/home/contents?**", (route) =>
    route.fulfill({ status: 503, json: { message: "Listing unavailable" } }),
  );
  await page
    .getByRole("button", { name: "Refresh workspace", exact: true })
    .click();
  await expect(page.getByRole("alert")).toContainText("Listing unavailable");
  await toggle.focus();
  expect(await tabSequence(page, 1)).toEqual(['button "Dismiss error"']);
  await page.keyboard.press("Enter");
  await expect(page.getByRole("alert")).toHaveCount(0);
  await expect
    .poll(() => focusedControl(page))
    .toBe('button "Collapse information"');
});

const alex = { "@id": "owner", firstName: "Alex", lastName: "Researcher" };
const sam = { "@id": "collaborator", firstName: "Sam", lastName: "Curator" };
const kim = { "@id": "kim", firstName: "Kim", lastName: "Analyst" };

/** Open the Research team on Groups' Manage tab, by keyboard. */
async function researchTeam(page) {
  await loaded(page, "/groups");
  const find = page.getByRole("combobox", {
    name: "Find a group",
    exact: true,
  });
  await find.focus();
  await page.keyboard.type("Research");
  await page.keyboard.press("Enter");
  await expect(page.getByLabel("Name", { exact: true })).toHaveValue(
    "Research team",
  );
}

test("creating a group moves focus to the emptied name, for the next group", async ({
  page,
  api,
}) => {
  await loaded(page, "/groups");
  await page.getByRole("tab", { name: "Create group", exact: true }).click();
  await page.getByLabel("Group name", { exact: true }).fill("Research team");
  // fill dispatches input before Angular's next render enables the submit button.
  // Start the keyboard journey once the populated form is ready to submit.
  await expect(
    page.getByRole("button", { name: "Create group", exact: true }),
  ).toBeEnabled();
  await page.keyboard.press("Tab");
  expect(await focusedControl(page)).toBe('button "Create group"');
  await page.keyboard.press("Enter");
  await expect(page.locator(".groups-created-group")).toBeVisible();
  await expect.poll(() => focusedControl(page)).toBe('textbox "Group name"');
  await expect(page.getByLabel("Group name", { exact: true })).toHaveValue("");
});

test("adding a member moves focus to the emptied member field, for the next member", async ({
  page,
  api,
}) => {
  api.members = [{ user: alex, administrator: true, member: true }];
  await researchTeam(page);
  const picker = page.getByRole("combobox", {
    name: "Add a member",
    exact: true,
  });
  await picker.focus();
  await page.keyboard.type("Sam");
  await page.keyboard.press("Enter");
  await expect(picker).toHaveValue("Sam Curator");
  await page.keyboard.press("Tab");
  expect(await focusedControl(page)).toBe('button "Add member"');
  await page.keyboard.press("Enter");
  await expect(page.locator(".groups-member-row")).toHaveCount(2);
  await expect.poll(() => focusedControl(page)).toBe('combobox "Add a member"');
  await expect(picker).toHaveValue("");
});

test("removing a member moves focus to the Remove button in its place, then to the last member's", async ({
  page,
  api,
}) => {
  const people = Object.fromEntries(
    [alex, sam, kim].map((person) => [person["@id"], person]),
  );
  let roster = [
    { user: alex, administrator: true, member: true },
    { user: sam, administrator: false, member: true },
    { user: kim, administrator: false, member: true },
  ];
  await page.route("**/api/group/groups/team/users", (route) => {
    if (route.request().method() === "PUT")
      roster = route
        .request()
        .postDataJSON()
        .users.map((member) => ({
          ...member,
          user: people[member.user["@id"]],
        }));
    return route.fulfill({
      json: { users: roster },
      headers: { ETag: '"fixture-revision"' },
    });
  });
  await researchTeam(page);
  // Refusing the question keeps the member, and focus goes back to the button that asked.
  await page
    .getByRole("button", {
      name: "Remove Sam Curator from the group",
      exact: true,
    })
    .focus();
  await page.keyboard.press("Enter");
  await expect.poll(() => focusedControl(page)).toBe('button "Cancel"');
  await page.keyboard.press("Enter");
  await expect(page.locator("dialog.confirmation-dialog")).toHaveCount(0);
  await expect
    .poll(() => focusedControl(page))
    .toBe('button "Remove Sam Curator from the group"');
  await expect(page.locator(".groups-member-row")).toHaveCount(3);
  for (const [name, next] of [
    ["Sam Curator", "Kim Analyst"],
    ["Kim Analyst", "Alex Researcher"],
  ]) {
    await page
      .getByRole("button", {
        name: `Remove ${name} from the group`,
        exact: true,
      })
      .focus();
    await page.keyboard.press("Enter");
    // The question opens on Cancel, so Tab reaches Yes.
    await expect.poll(() => focusedControl(page)).toBe('button "Cancel"');
    await page.keyboard.press("Tab");
    await page.keyboard.press("Enter");
    await expect(
      page.locator(".groups-member-row").filter({ hasText: name }),
    ).toHaveCount(0);
    await expect
      .poll(() => focusedControl(page))
      .toBe(`button "Remove ${next} from the group"`);
  }
});

test("saving or cancelling a description moves focus to the description", async ({
  page,
  api,
}) => {
  await loaded(page, "/dashboard?view=list");
  await page.getByRole("row", { name: /^Template Study metadata/ }).click();
  const description = page
    .getByRole("complementary", { name: "Resource information" })
    .getByRole("textbox", { name: "Description", exact: true });
  await expect(description).toBeEnabled();
  await description.fill("A saved description");
  // Input dispatch precedes Angular's render of the dirty-state actions. Tab only once
  // those controls exist, while still asserting the textarea retained focus.
  await expect(
    page.getByRole("button", { name: "Save", exact: true }),
  ).toBeEnabled();
  await expect(description).toBeFocused();
  expect(await tabSequence(page, 2)).toEqual([
    'button "Cancel"',
    'button "Save"',
  ]);
  await page.keyboard.press("Enter");
  await expect(
    page.getByRole("button", { name: "Save", exact: true }),
  ).toHaveCount(0);
  await expect.poll(() => focusedControl(page)).toBe('textbox "Description"');
  await expect(description).toBeEnabled();
  await description.fill("A cancelled description");
  await expect(
    page.getByRole("button", { name: "Cancel", exact: true }),
  ).toBeVisible();
  await expect(description).toBeFocused();
  expect(await tabSequence(page, 1)).toEqual(['button "Cancel"']);
  await page.keyboard.press("Enter");
  await expect(
    page.getByRole("button", { name: "Cancel", exact: true }),
  ).toHaveCount(0);
  await expect.poll(() => focusedControl(page)).toBe('textbox "Description"');
  await expect(description).toHaveValue(
    "A representative template for shared research.",
  );
});

test("a pointer press lands focus where the keyboard does, for groups and descriptions", async ({
  page,
  api,
}) => {
  api.members = [{ user: alex, administrator: true, member: true }];
  await loaded(page, "/groups");
  await page.getByRole("tab", { name: "Create group", exact: true }).click();
  const name = page.getByLabel("Group name", { exact: true });
  await name.fill("Research team");
  await page.getByRole("button", { name: "Create group", exact: true }).click();
  await expect(page.locator(".groups-created-group")).toBeVisible();
  await expect(name).toHaveValue("");
  await expect.poll(() => focusedControl(page)).toBe('textbox "Group name"');

  const picker = page.getByRole("combobox", {
    name: "Add a member",
    exact: true,
  });
  await picker.fill("Sam");
  await page.getByRole("option", { name: "Sam Curator", exact: true }).click();
  await page.getByRole("button", { name: "Add member", exact: true }).click();
  await expect(page.locator(".groups-member-row")).toHaveCount(2);
  await expect(picker).toHaveValue("");
  await expect.poll(() => focusedControl(page)).toBe('combobox "Add a member"');

  await page
    .getByRole("button", {
      name: "Remove Sam Curator from the group",
      exact: true,
    })
    .click();
  await page
    .locator("dialog.confirmation-dialog")
    .getByRole("button", { name: "Yes", exact: true })
    .click();
  await expect(page.locator(".groups-member-row")).toHaveCount(1);
  await expect
    .poll(() => focusedControl(page))
    .toBe('button "Remove Alex Researcher from the group"');

  await loaded(page, "/dashboard?view=list");
  await page.getByRole("row", { name: /^Template Study metadata/ }).click();
  const description = page.getByRole("textbox", {
    name: "Description",
    exact: true,
  });
  await expect(description).toBeEnabled();
  await description.fill("A saved description");
  // Input dispatch precedes Angular's render of the dirty-state actions. Tab only once
  // those controls exist, while still asserting the textarea retained focus.
  await expect(
    page.getByRole("button", { name: "Save", exact: true }),
  ).toBeEnabled();
  await expect(description).toBeFocused();
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(
    page.getByRole("button", { name: "Save", exact: true }),
  ).toHaveCount(0);
  await expect.poll(() => focusedControl(page)).toBe('textbox "Description"');
  await expect(description).toBeEnabled();
  await description.fill("A cancelled description");
  await expect(
    page.getByRole("button", { name: "Cancel", exact: true }),
  ).toBeVisible();
  await expect(description).toBeFocused();
  await page.getByRole("button", { name: "Cancel", exact: true }).click();
  await expect(
    page.getByRole("button", { name: "Cancel", exact: true }),
  ).toHaveCount(0);
  await expect.poll(() => focusedControl(page)).toBe('textbox "Description"');
});

test("New, then Folder, opens its dialog, and closing it returns focus to New", async ({
  page,
  api,
}) => {
  await loaded(page, "/dashboard");
  await page.getByRole("button", { name: "New", exact: true }).focus();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("button", { name: "Folder", exact: true })).toBeVisible();
  expect(await tabSequence(page, 1)).toEqual(['button "Folder"']);
  await page.keyboard.press("Enter");
  const dialog = page.getByRole("dialog", { name: "New folder", exact: true });
  await expect(dialog).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
  await expect.poll(() => focusedControl(page)).toBe('button "New"');
});
