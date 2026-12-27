import AxeBuilder from "@axe-core/playwright";
import { test, expect, resource, afterHelpDelay } from "./fixtures.mjs";
import { CHROMIUM_ONLY, comparePixels } from "./browser-tags.mjs";
const folder = {
  ...resource,
  "@id": "destination",
  resourceType: "folder",
  "schema:name": "Archive",
  currentUserPermissions: { capabilities: ["readResource", "moveIntoFolder"] },
};
const items = ["a", "b", "c"].map((id) => ({
  ...resource,
  "@id": id,
  resourceType: "instance",
  "schema:name": `Sample ${id}`,
}));
async function setup(page, extra = []) {
  // Each moved item's destination, as its move command named it. The mock places an item where the
  // command put it, so a move into the wrong folder cannot look like the intended one.
  const moved = new Map();
  const here = (r) => (moved.get(r["@id"]) ?? "home") === "home";
  await page.route("**/api/resource/**", async (route) => {
    const request = route.request(),
      path = new URL(request.url()).pathname;
    if (path.endsWith('/search'))
      return route.fulfill({ json: { resources: [], totalCount: 0 } });
    if (path.includes("/contents"))
      return route.fulfill({
        json: {
          resources: [folder, ...items.filter(here), ...extra],
          totalCount: 1 + items.filter(here).length + extra.length,
          pathInfo: [],
        },
      });
    if (path.endsWith("/move-resource-to-folder")) {
      const { "@id": id, targetFolderId } = request.postDataJSON();
      moved.set(id, targetFolderId);
      return route.fulfill({ json: {} });
    }
    const id = decodeURIComponent(path.split("/").filter(Boolean).at(-1));
    const r = [folder, ...items, ...extra].find(
      (r) => path.includes("/" + r["@id"] + "/") || id === r["@id"],
    );
    // Anything else, the home folder included, is the shared fixture's to answer or refuse.
    if (!r) return route.fallback();
    return route.fulfill({ json: {...r, pathInfo: r.pathInfo ?? [{"@id": moved.get(r["@id"]) ?? "home", resourceType:"folder"}, r]}, headers: { ETag: '"' + r["@id"] + '"' } });
  });
  await page.goto("/dashboard");
  await expect(page.getByRole("button", { name: "Grid view", exact: true })).toHaveAttribute("aria-pressed", "true");
  return moved;
}
for (const grid of [true, false]) {
  test(`folder double-click works with information collapsed in ${grid ? "grid" : "list"} view`, async ({page, api}) => {
    await setup(page);
    if (!grid) await page.getByRole("button", {name: "List view", exact: true}).click();
    await page.getByRole("button", {name: "Collapse information", exact: true}).click();
    const row = page.locator('[data-resource-id="destination"]');
    await row.locator(grid ? ".explorer-name" : ".resource-icon").dblclick();
    await expect(page).toHaveURL(/folderId=destination/);
    await expect(page.getByRole("button", {name: "Expand information", exact: true})).toBeVisible();
  });
  for (const target of [".resource-icon", ".explorer-modified", "td:first-child"]) {
    test(`double-clicking folder ${target} opens it in ${grid ? "grid" : "list"} view`, async ({page, api}) => {
      await setup(page);
      if (!grid) await page.getByRole("button", {name: "List view", exact: true}).click();
      const folderRow = page.locator('[data-resource-id="destination"]');
      await folderRow.locator(target).click();
      await expect(folderRow).toHaveAttribute("aria-selected", "true");
      await expect(page).not.toHaveURL(/folderId=destination/);
      await folderRow.locator(target).dblclick();
      await expect(page).toHaveURL(/folderId=destination/);
    });
  }
}
test("selection updates details but only the toggle opens information", async ({page, api}) => {
  await setup(page);
  const info = page.getByRole("complementary", {name: "Resource information"});
  await page.getByRole("button", {name: "Collapse information", exact: true}).click();
  await page.locator('[data-resource-id="a"] .explorer-name').click();
  await expect(info).toBeHidden();
  await page.locator('[data-resource-id="b"] .explorer-name').click({modifiers: ["ControlOrMeta"]});
  await expect(page.locator('.explorer-item.selected')).toHaveCount(2);
  await expect(info).toBeHidden();
  await page.locator('[data-resource-id="b"]').press("Space");
  await expect(info).toBeHidden();
  await page.getByRole("button", {name: "Expand information", exact: true}).click();
  await expect(info).toBeVisible();
  await expect(info.locator("h2")).toHaveText("Sample b");
  await page.locator('[data-resource-id="a"] .explorer-name').click();
  await expect(info).toBeVisible();
  await expect(info.locator("h2")).toHaveText("Sample a");
});
test("double-clicking folder actions does not open the folder", async ({page, api}) => {
  await setup(page);
  await page.getByRole("button", {name: "Actions for Archive", exact: true}).dblclick();
  await expect(page).not.toHaveURL(/folderId=destination/);
});

for (const kind of ["template", "element", "field", "instance"]) {
  test(`double-clicking any part of a ${kind} grid card opens its editor`, async ({page, api}) => {
    const artifact = {...resource, '@id': `card-${kind}`, resourceType: kind};
    const editorPath = `/${kind}s/edit/${artifact['@id']}`;
    await page.route(url => url.pathname === editorPath, route => route.fulfill({
      contentType: 'text/html', body: '<h1>Editor destination</h1>',
    }));
    await setup(page, [artifact]);
    const targets = ['.resource-icon svg', '.explorer-name', 'time', null];
    if (kind !== 'instance') targets.push('.explorer-release');
    for (const selector of targets) {
      // Each case starts without the previous target's hover. Otherwise a reload under the
      // stationary pointer can open the name's hoverable tooltip over the next click target.
      await page.mouse.move(0, 0);
      await page.goto('/dashboard');
      const card = page.locator(`[data-resource-id="${artifact['@id']}"]`);
      const target = selector ? card.locator(selector) : card;
      const options = selector ? {} : {position: {x: 8, y: 60}};
      // The address is settled once the listing it names is shown.
      await expect(card).toBeVisible();
      const returnTo = page.url();
      await target.click(options);
      await expect(card).toHaveAttribute("aria-selected", "true");
      await expect(page).toHaveURL(returnTo);
      await target.dblclick(options);
      await expect(page).toHaveURL(url => url.pathname === editorPath);
      // The way back names the artifact, so the dashboard selects it again.
      const expected = new URL(returnTo);
      expected.searchParams.set('selected', artifact['@id']);
      expect(new URL(page.url()).searchParams.get('returnTo')).toBe(expected.href);
    }
  });
}

test('a return that names an artifact selects it once, and the address forgets it', async ({page, api}) => {
  await setup(page);
  await page.goto('/dashboard?selected=b');
  const card = page.locator('[data-resource-id="b"]');
  await expect(card).toHaveAttribute("aria-selected", "true");
  await expect(page.locator('.information')).toContainText('Sample b');
  await expect(page).not.toHaveURL(/selected=/);
  // An artifact the listing does not hold selects nothing.
  await page.goto('/dashboard?selected=elsewhere');
  await expect(page.locator('.explorer-item.selected')).toHaveCount(0);
  await expect(page).not.toHaveURL(/selected=/);
});

// A return can also name the Info panel tab the artifact was left on. Only an artifact with
// versions has the Version tab, so an instance named with it shows Details.
const template = {...resource, '@id': 'tpl', 'schema:name': 'Sample template'};
for (const [id, tab, shown] of [
  ['tpl', 'version', 'Version'],
  ['tpl', 'info', 'Details'],
  ['tpl', 'unknown', 'Details'],
  ['b', 'version', 'Details'],
]) {
  test(`a return that names ${id} on the ${tab} tab shows ${shown}, and the address forgets both`, async ({page, api}) => {
    await setup(page, [template]);
    // The view switch can show before the test has seen the dashboard request its own listing, and a
    // busy machine widens that gap. Counting starts once that listing is shown, so it counts only the
    // listing the return loads.
    await expect(page.locator('[data-resource-id="tpl"]')).toBeVisible();
    let listings = 0;
    page.on('request', r => { if (new URL(r.url()).pathname.endsWith('/contents')) listings++; });
    await page.goto(`/dashboard?selected=${id}&tab=${tab}`);
    await expect(page.locator(`[data-resource-id="${id}"]`)).toHaveAttribute("aria-selected", "true");
    const info = page.locator('.information');
    await expect(info.getByRole('tab', {name: shown, exact: true})).toHaveAttribute('aria-selected', 'true');
    await expect(info.locator('.version')).toHaveCount(shown === 'Version' ? 1 : 0);
    await expect(page).not.toHaveURL(/[?&](selected|tab)=/);
    // Dropping the two parameters does not load the listing again.
    expect(listings).toBe(1);
    // Another selection starts on Details, as it always has.
    await page.locator('[data-resource-id="a"]').click();
    await expect(info.getByRole('tab', {name: 'Details', exact: true})).toHaveAttribute('aria-selected', 'true');
  });
}

test('artifact card actions and list metadata do not trigger the double-click shortcut', async ({page, api}) => {
  await setup(page, [resource]);
  const card = page.locator('[data-resource-id="template"]');
  await card.getByRole('button', {name: 'Actions for Study metadata', exact: true}).dblclick();
  await expect(page).toHaveURL(/\/dashboard\?sort=name$/);
  await page.getByRole('button', {name: 'List view', exact: true}).click();
  await card.locator('.resource-icon').dblclick();
  await card.locator('time').dblclick();
  await expect(card).toHaveAttribute("aria-selected", "true");
  // Still the dashboard. The address records the sort and the list view, and nothing the double-clicks did.
  await expect(page).toHaveURL(/\/dashboard\?sort=name&view=list$/);
});

test("grid retains compact sizing, range and list selection, and moves a group with revisions", async ({
  page,
  api,
}) => {
  const moved = await setup(page);
  const rows = page.locator(".explorer-item");
  await expect(rows).toHaveCount(4);
  expect((await rows.nth(1).boundingBox()).height).toBe(106);
  await rows.nth(1).click({ position: { x: 20, y: 90 } });
  await rows.nth(3).click({ position: { x: 20, y: 90 }, modifiers: ["Shift"] });
  await expect(page.locator(".explorer-item.selected")).toHaveCount(3);
  const info = page.getByRole("complementary", { name: "Resource information" });
  await expect(info.getByRole("heading")).toHaveCount(0);
  await expect(info.getByText("Select an item to see its details", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "List view", exact: true }).click();
  await expect(page.locator(".explorer-item.selected")).toHaveCount(3);
  await page.getByRole("button", { name: "Grid view", exact: true }).click();
  await expect(page.locator(".table-scroll")).toHaveClass(/explorer-grid/);
  await expect(rows.nth(1)).not.toHaveClass(/cdk-drag-disabled/);
  const source = await rows.nth(1).boundingBox(),
    destination = await rows.first().boundingBox();
  await page.mouse.move(source.x + 20, source.y + 85);
  await page.mouse.down();
  await page.mouse.move(source.x + 25, source.y + 80, { steps: 3 });
  await expect(page.locator("body")).toHaveClass(/explorer-dragging/);
  await expect(page.locator("body")).not.toHaveClass(/explorer-can-drop/);
  await expect(rows.first()).toHaveClass(/explorer-drop-eligible/);
  await page.mouse.move(destination.x + 40, destination.y + 80, { steps: 12 });
  await expect(page.locator(".cdk-drag-preview")).toHaveCount(1);
  const preview = page.locator('cedar-drag-preview');
  await expect(preview).toContainText('3 selected');
  await expect(preview.locator('.item')).toHaveCount(3);
  await expect(preview).toContainText('Move here: Archive');
  await expect(page.locator('body')).toHaveClass(/explorer-can-drop/);
  await expect(rows.first()).toHaveClass(/explorer-drop-target/);
  await expect(rows.first()).toContainText('Move here');
  if (comparePixels())
    await expect(page).toHaveScreenshot('drag-selection.png');
  await page.mouse.up();
  await expect.poll(() => moved.size).toBe(3);
  // Every selected item went into the folder it was dropped on.
  expect(Object.fromEntries(moved)).toEqual({ a: "destination", b: "destination", c: "destination" });
  await expect(rows).toHaveCount(1);
  await expect(rows.first()).toHaveClass(/explorer-move-complete/);
  await expect(page.locator('.cdk-drag-preview')).toHaveCount(0);
  await expect(page.locator('body')).not.toHaveClass(/explorer-dragging/);
  await expect(rows.first()).not.toHaveClass(/explorer-move-complete/, {timeout: 3000});
});
for (const grid of [true, false]) {
  test(`dropping outside a folder cancels a single-item drag in ${grid ? 'grid' : 'list'}`, async ({page, api}) => {
    const moved = await setup(page);
    if (!grid) await page.getByRole('button', {name: 'List view', exact: true}).click();
    const source = page.locator('[data-resource-id="a"]');
    const box = await source.boundingBox();
    await page.mouse.move(box.x + 20, box.y + box.height - 10);
    await page.mouse.down();
    const target = await page.locator('[data-resource-id="b"]').boundingBox();
    await page.mouse.move(target.x + 20, target.y + target.height - 10, {steps: 12});
    await expect(page.locator('cedar-drag-preview')).toContainText('Sample a');
    await expect(page.locator('cedar-drag-preview')).toContainText('Drag onto a folder');
    await expect(page.locator('cedar-drag-preview .count')).toHaveCount(0);
    await expect(page.locator('body')).toHaveCSS('cursor', 'not-allowed');
    await page.mouse.up();
    await expect(page.locator('cedar-drag-preview')).toHaveCount(0);
    await expect(page.locator('body')).not.toHaveClass(/explorer-dragging/);
    expect(moved.size).toBe(0);
    await expect(source).toHaveClass(/selected/);
  });
}
test("dragging suppresses existing, underlying and copy-control tooltips until release", async ({page, api}) => {
  const moved = await setup(page);
  const source = page.locator('[data-resource-id="a"]');
  await source.click({position: {x: 20, y: 90}});
  const copy = page.getByRole('button', {name: 'Copy identifier', exact: true});
  await expect(copy).toBeVisible();
  await source.locator('.resource-icon').hover();
  await expect(page.getByRole('tooltip')).toHaveText('Instance');
  const start = await source.locator('.resource-icon').boundingBox();
  await page.mouse.move(start.x + start.width / 2, start.y + start.height / 2);
  await page.mouse.down();
  for (const control of [
    page.locator('[data-resource-id="destination"] .resource-icon'),
    page.getByRole('button', {name: 'Actions for Archive', exact: true}),
    page.getByRole('button', {name: 'Refresh workspace', exact: true}),
    copy,
  ]) {
    const box = await control.boundingBox();
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2, {steps: 8});
    await expect(page.locator('body')).toHaveClass(/explorer-dragging/);
    // Wait beyond the normal tooltip delay while the pointer stays over the control.
    await afterHelpDelay(page);
    await expect(page.getByRole('tooltip')).toHaveCount(0);
  }
  await page.mouse.up();
  await expect(page.locator('body')).not.toHaveClass(/explorer-dragging/);
  await afterHelpDelay(page);
  await expect(page.getByRole('tooltip')).toHaveCount(0);
  expect(moved.size).toBe(0);
  await page.mouse.move(0, 0);
  await copy.hover();
  await expect(page.getByRole('tooltip')).toHaveText('Copy identifier');
  await page.getByRole('button', {name: 'Refresh workspace', exact: true}).hover();
  await expect(page.getByRole('tooltip')).toHaveText('Refresh workspace');
});

test("marquee selects cards and keyboard extends selection without opening a resource", async ({
  page,
  api,
}) => {
  await setup(page);
  const rows = page.locator(".explorer-item");
  await expect(rows).toHaveCount(4);
  const first = await rows.first().boundingBox();
  await page.mouse.move(first.x + 2, first.y - 5);
  await page.mouse.down();
  await page.mouse.move(first.x + first.width - 5, first.y + 80, { steps: 8 });
  await page.mouse.up();
  await expect(page.locator(".explorer-item.selected")).toHaveCount(1);
  await rows.nth(1).click({ position: { x: 20, y: 90 } });
  await rows.nth(1).press("Shift+ArrowRight");
  await expect(page.locator(".explorer-item.selected")).toHaveCount(2);
  await expect(page).toHaveURL(/dashboard/);
});

// The selection tint is about 1.2:1, too faint to mark anything on its own.
test("the pressed view and a selected row are marked in the theme colour as well as tinted", async ({
  page,
  api,
}) => {
  await setup(page);
  const primary = "rgb(15, 118, 134)";
  const frame = `${primary} 0px 0px 0px 1px inset`;
  const grid = page.getByRole("button", { name: "Grid view", exact: true });
  const list = page.getByRole("button", { name: "List view", exact: true });
  await expect(grid).toHaveCSS("box-shadow", frame);
  await expect(list).toHaveCSS("box-shadow", "none");
  await list.click();
  await expect(list).toHaveCSS("box-shadow", frame);
  await expect(grid).toHaveCSS("box-shadow", "none");
  const rows = page.locator(".explorer-item");
  await rows.nth(1).locator(".explorer-modified").click();
  await expect(rows.nth(1)).toHaveClass(/selected/);
  // Longhands, because Chromium and WebKit order the outline shorthand differently.
  await expect(rows.nth(1)).toHaveCSS("outline-style", "solid");
  await expect(rows.nth(1)).toHaveCSS("outline-width", "1px");
  await expect(rows.nth(1)).toHaveCSS("outline-color", primary);
  await expect(rows.nth(2)).toHaveCSS("outline-style", "none");
});

const marquee = (page) => page.locator(".explorer-marquee");
async function cards(page) {
  const boxes = {};
  for (const id of ["destination", "a", "b", "c"])
    boxes[id] = await page.locator(`[data-resource-id="${id}"]`).boundingBox();
  return boxes;
}
async function expectSelected(page, ids) {
  // Two frames let the last move's selection reach the cards, so a count of none is not read too early.
  await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
  await expect(page.locator(".explorer-item.selected")).toHaveCount(ids.length);
  for (const id of ids) await expect(page.locator(`[data-resource-id="${id}"]`)).toHaveClass(/selected/);
}

test("the marquee selects a card its edge only touches", async ({ page, api }) => {
  await setup(page);
  const { destination: first, c: last } = await cards(page);
  const x = Math.floor(first.x + 50);
  // Down to the first row: a pixel short of the cards' top edge, then on it.
  const top = Math.ceil(first.y);
  await page.mouse.move(x, top - 10);
  await page.mouse.down();
  await page.mouse.move(x + 10, top - 1);
  await expect(marquee(page)).toBeVisible();
  await expectSelected(page, []);
  await page.mouse.move(x + 10, top);
  await expectSelected(page, ["destination"]);
  await page.mouse.up();
  // Up to the last card: a pixel short of its bottom edge, then on it.
  const bottom = Math.floor(last.y + last.height);
  await page.mouse.move(x, bottom + 15);
  await page.mouse.down();
  await page.mouse.move(x + 10, bottom + 1);
  await expectSelected(page, []);
  await page.mouse.move(x + 10, bottom);
  await expectSelected(page, ["c"]);
  await page.mouse.up();
  await expectSelected(page, ["c"]);
});

for (const key of ["ControlOrMeta", "Shift", null]) {
  test(`a marquee drawn ${key ? `with ${key} adds to` : "alone replaces"} the selection`, async ({ page, api }) => {
    await setup(page);
    const { a, b, c } = await cards(page);
    await page.locator('[data-resource-id="a"]').click({ position: { x: 20, y: 90 } });
    await expectSelected(page, ["a"]);
    if (key) await page.keyboard.down(key);
    // From the empty space below the third card, over the second and third, then back to the third.
    await page.mouse.move(b.x + 35, c.y + 50);
    await page.mouse.down();
    await page.mouse.move(a.x + 50, a.y + 50, { steps: 4 });
    await expectSelected(page, ["a", "b"]);
    await page.mouse.move(b.x + 50, b.y + 50, { steps: 4 });
    await expectSelected(page, key ? ["a", "b"] : ["b"]);
    await page.mouse.up();
    if (key) await page.keyboard.up(key);
    await expectSelected(page, key ? ["a", "b"] : ["b"]);
  });
}

test("a drag that begins on a card draws no marquee", async ({ page, api }) => {
  await setup(page);
  const { destination, a, b } = await cards(page);
  await page.locator('[data-resource-id="c"]').click({ position: { x: 20, y: 90 } });
  await expectSelected(page, ["c"]);
  // The folder cannot be moved, so a press on it starts no drag of either kind.
  await page.mouse.move(destination.x + 20, destination.y + 90);
  await page.mouse.down();
  await page.mouse.move(b.x + 40, b.y + 60, { steps: 8 });
  await expect(marquee(page)).toBeHidden();
  await expect(page.locator("body")).not.toHaveClass(/explorer-dragging/);
  await expectSelected(page, ["c"]);
  await page.mouse.up();
  // A card that can be moved starts a move instead.
  await page.mouse.move(a.x + 20, a.y + 90);
  await page.mouse.down();
  await page.mouse.move(b.x + 40, b.y + 60, { steps: 8 });
  await expect(page.locator("body")).toHaveClass(/explorer-dragging/);
  await expect(marquee(page)).toBeHidden();
  await page.mouse.up();
  await expect(page.locator("body")).not.toHaveClass(/explorer-dragging/);
  await expect(marquee(page)).toBeHidden();
});

test("the click that ends a marquee drag changes nothing", async ({ page, api }) => {
  await setup(page);
  const { a, b, c } = await cards(page);
  // Pressed on empty space and released over a card, the click lands on the explorer itself.
  // Were it not ignored, it would clear the selection.
  await page.mouse.move(b.x + 35, c.y + 50);
  await page.mouse.down();
  await page.mouse.move(a.x + 50, a.y + 50, { steps: 4 });
  await page.mouse.up();
  await expectSelected(page, ["a", "b"]);
  // Released on empty space between two cards, likewise.
  await page.mouse.move(b.x + 35, c.y + 50);
  await page.mouse.down();
  await page.mouse.move((a.x + a.width + b.x) / 2, b.y + 60, { steps: 4 });
  await page.mouse.up();
  await expectSelected(page, ["b"]);
});

test("a click on empty space clears the selection, however it was made", async ({ page, api }) => {
  await setup(page);
  const { a, b, c } = await cards(page);
  const card = (id) => page.locator(`[data-resource-id="${id}"]`).click({ position: { x: 20, y: 90 } });
  // Below the second card, where the second row holds no card.
  const empty = [b.x + 35, c.y + 50];
  await card("c");
  await expectSelected(page, ["c"]);
  await page.mouse.click(...empty);
  await expectSelected(page, []);
  // A card chosen after a marquee had touched others.
  await page.mouse.move(...empty);
  await page.mouse.down();
  await page.mouse.move(a.x + 50, a.y + 50, { steps: 4 });
  await page.mouse.up();
  await expectSelected(page, ["a", "b"]);
  await card("c");
  await expectSelected(page, ["c"]);
  await page.mouse.click(...empty);
  await expectSelected(page, []);
  // A card chosen after the last press on empty space.
  await card("a");
  await page.mouse.click(...empty);
  await expectSelected(page, []);
});

for (const key of ["ControlOrMeta", "Shift"]) {
  test(`a click on empty space with ${key} keeps the selection`, async ({ page, api }) => {
    await setup(page);
    const { b, c } = await cards(page);
    await page.locator('[data-resource-id="a"]').click({ position: { x: 20, y: 90 } });
    await expectSelected(page, ["a"]);
    await page.keyboard.down(key);
    await page.mouse.click(b.x + 35, c.y + 50);
    await page.keyboard.up(key);
    await expectSelected(page, ["a"]);
  });
}

test("a marquee that touches no card leaves none selected", async ({ page, api }) => {
  await setup(page);
  const { b, c } = await cards(page);
  await page.locator('[data-resource-id="c"]').click({ position: { x: 20, y: 90 } });
  await expectSelected(page, ["c"]);
  await page.mouse.move(b.x + 35, c.y + 50);
  await page.mouse.down();
  await page.mouse.move(b.x + 45, c.y + 55, { steps: 2 });
  await expect(marquee(page)).toBeVisible();
  await expectSelected(page, []);
  await page.mouse.up();
  await expectSelected(page, []);
});

test.describe("on a touchscreen", () => {
  test.use({ hasTouch: true });
  test("a tap on empty space clears the selection", async ({ page, api }) => {
    await setup(page);
    const { b, c } = await cards(page);
    await page.locator('[data-resource-id="c"]').tap({ position: { x: 20, y: 90 } });
    await expectSelected(page, ["c"]);
    await page.touchscreen.tap(b.x + 35, c.y + 50);
    await expectSelected(page, []);
  });
  // Only Chromium takes a finger drawn through its DevTools protocol.
  test("a scroll that begins on empty space keeps the selection", { tag: CHROMIUM_ONLY }, async ({ page, api }) => {
    // Enough cards to scroll, with one alone in the last row of three.
    const extra = Array.from({ length: 39 }, (_, i) => ({
      ...resource,
      "@id": `x${i}`,
      resourceType: "instance",
      "schema:name": `Extra ${i}`,
    }));
    await setup(page, extra);
    await page.locator('[data-resource-id="a"]').tap({ position: { x: 20, y: 90 } });
    await expectSelected(page, ["a"]);
    const explorer = page.locator(".table-scroll");
    await explorer.evaluate((e) => (e.scrollTop = e.scrollHeight));
    const bottom = await explorer.evaluate((e) => e.scrollTop);
    // The middle of the empty space beside the last card, beyond the reach of the browser's touch
    // adjustment, which would move a touch near a card onto it.
    const last = await page.locator(".explorer-item").last().boundingBox();
    const [x, y] = [Math.floor(last.x + last.width * 1.5 + 10), Math.floor(last.y + last.height / 2)];
    expect(await page.evaluate(([x, y]) => !document.elementFromPoint(x, y).closest(".explorer-item"), [x, y])).toBe(true);
    // A finger drawn down the screen scrolls the explorer back up.
    const cdp = await page.context().newCDPSession(page);
    await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x, y }] });
    for (let step = 1; step <= 10; step++)
      await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ x, y: y + step * 20 }] });
    await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
    await expect.poll(() => explorer.evaluate((e) => e.scrollTop)).toBeLessThan(bottom);
    await expectSelected(page, ["a"]);
  });
});

test("the marquee spans the press and the pointer, and hides on release", async ({ page, api }) => {
  await setup(page);
  const { destination, a, b, c } = await cards(page);
  await expect(marquee(page)).toBeHidden();
  // From below the third card to the gap between the first two.
  const x0 = Math.floor(b.x + 35), y0 = Math.floor(c.y + c.height + 10);
  const x1 = Math.floor((destination.x + destination.width + a.x) / 2), y1 = Math.floor(a.y + 60);
  await page.mouse.move(x0, y0);
  await page.mouse.down();
  await page.mouse.move(x1, y1, { steps: 6 });
  await expect(marquee(page)).toBeVisible();
  expect(await marquee(page).boundingBox()).toEqual({ x: x1, y: y1, width: x0 - x1, height: y0 - y1 });
  await expect(marquee(page)).toHaveCSS("pointer-events", "none");
  await expectSelected(page, ["a", "b"]);
  if (comparePixels())
    await expect(page).toHaveScreenshot("marquee.png");
  await page.mouse.up();
  await expect(marquee(page)).toBeHidden();
  await expectSelected(page, ["a", "b"]);
});

for (const width of [1280, 375]) {
  test(`compact grid is accessible and fits at ${width}`, async ({
    page,
    api,
  }) => {
    await page.setViewportSize({ width, height: 800 });
    await setup(page);
    await page.mouse.move(0, 0);
    await expect(page.locator(".explorer-grid")).toBeVisible();
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    ).toBe(true);
    expect(
      await page
        .locator(".explorer-grid")
        .evaluate((el) => el.scrollWidth <= el.clientWidth),
    ).toBe(true);
    expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
    if (comparePixels())
      await expect(page).toHaveScreenshot(`grid-${width}.png`, {
        fullPage: true,
      });
  });
}

test("schema cards show version and release status without expanding the cards", async ({
  page,
  api,
  browserName,
}) => {
  await page.route("**/api/resource/folders/home/contents?**", (route) =>
    route.fulfill({
      json: {
        resources: ["template", "element", "field", "instance", "folder"].map(
          (resourceType, index) => ({
            ...resource,
            resourceType,
            isOpen: true,
            "@id": `schema-${index}`,
            "schema:name":
              "A long schema artifact name that occupies two lines",
            "pav:version": "2.1.0",
            "bibo:status": index === 0 ? "bibo:published" : "bibo:draft",
          }),
        ),
        totalCount: 5,
        pathInfo: [],
      },
    }),
  );
  await page.route("**/templates/schema-0/report", (route) =>
    route.fulfill({
      json: {
        ...resource,
        "@id": "schema-0",
        "pav:version": "2.1.0",
        "bibo:status": "bibo:published",
      },
    }),
  );
  await page.goto("/dashboard");
  await page.getByRole("button", { name: "Grid view", exact: true }).click();
  const cards = page.locator(".explorer-item");
  await expect(cards).toHaveCount(5);
  await expect(cards.nth(0).locator(".explorer-release")).toHaveText(
    "2.1.0 · Published",
  );
  await expect(cards.nth(1).locator(".explorer-release")).toHaveText(
    "2.1.0 · Draft",
  );
  await expect(cards.nth(2).locator(".explorer-release")).toHaveText(
    "2.1.0 · Draft",
  );
  await expect(cards.nth(3).locator(".explorer-release")).toHaveCount(0);
  await expect(cards.nth(4).locator(".explorer-release")).toHaveCount(0);
  await expect(cards.nth(4).getByRole('button', {name: /^Preview /})).toHaveCount(0);
  for (const card of (await cards.all()).slice(0, 4)) {
    const eye = card.getByRole('button', {name: /^Preview /});
    await expect(eye).toBeVisible();
    const cardBox = await card.boundingBox(), eyeBox = await eye.boundingBox();
    expect(eyeBox.x).toBeGreaterThan(cardBox.x + cardBox.width / 2);
    expect(eyeBox.y).toBeGreaterThan(cardBox.y + cardBox.height / 2);
  }
  for (const card of await cards.all()) {
    await expect(card.locator('.explorer-kind')).toHaveCSS('font-style', 'normal');
    if (await card.locator('.explorer-release').count()) {
      await expect(card.locator('.explorer-status')).toHaveCSS('font-style', 'normal');
      const release = await card.locator('.explorer-release').boundingBox();
      const icon = await card.locator('.resource-icon').boundingBox();
      const actions = await card.locator('.row-actions').boundingBox();
      expect(release.x).toBeGreaterThanOrEqual(icon.x + icon.width);
      expect(release.x + release.width).toBeLessThanOrEqual(actions.x);
      expect(Math.abs(release.y - icon.y)).toBeLessThanOrEqual(8);
      expect(await card.locator('.explorer-release').evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
    }
    const height = (await card.boundingBox()).height;
    // Keep the original Chromium geometry exact; native font metrics differ by one CSS pixel.
    if (browserName === 'chromium') expect(height).toBe(106);
    else {
      expect(height).toBeGreaterThanOrEqual(106);
      expect(height).toBeLessThanOrEqual(107);
    }
    await expect(card.locator("time")).toBeVisible();
    const center = box => box.y + box.height / 2;
    const icon = await card.locator(".resource-icon svg").boundingBox();
    for (const action of await card.locator(".row-actions > a svg, .row-actions > button svg").all()) {
      expect(Math.abs(center(await action.boundingBox()) - center(icon))).toBeLessThanOrEqual(1);
    }
  }
});


test("card icons share colour, spacing and the right-hand column", async ({page, api}) => {
  await setup(page, [{...resource, isOpen: true}]);
  await expect(page.locator('.brand')).toContainText('CEDAR Workspace');
  const cards = page.locator('.explorer-item');
  await expect(cards).toHaveCount(5);
  await expect(cards.first().locator('.resource-icon')).toHaveCSS('color', await cards.nth(1).locator('.resource-icon').evaluate(el => getComputedStyle(el).color));
  const card = cards.nth(1);
  const eye = await card.locator('.explorer-preview').boundingBox();
  const menu = await card.getByRole('button', {name: 'Actions for Sample a'}).boundingBox();
  const bounds = await card.boundingBox();
  expect(eye.x + eye.width / 2).toBeCloseTo(menu.x + menu.width / 2, 1);
  expect(bounds.y + bounds.height - eye.y - eye.height).toBeLessThanOrEqual(6);
  const actions = cards.last().locator('.row-actions > a, .row-actions > button');
  await expect(actions).toHaveCount(3);
  const boxes = await actions.evaluateAll(nodes => nodes.map(node => {
    const {x, y, width, height} = node.getBoundingClientRect();
    return {x, y, width, height};
  }));
  expect(boxes.map(box => box.width)).toEqual([24, 24, 24]);
  expect(boxes.map(box => box.y)).toEqual([boxes[0].y, boxes[0].y, boxes[0].y]);
  expect(boxes[1].x - boxes[0].x).toBe(boxes[2].x - boxes[1].x);
  if (comparePixels()) await expect(cards.last()).toHaveScreenshot('template-card-actions.png');
  await cards.first().getByRole('button', {name: 'Actions for Archive'}).click();
  const entries = page.locator('.resource-menu button');
  await expect(entries).toHaveText(['Open', 'Permissions', 'Move', 'Rename', 'Delete', 'Enable OpenView', 'Disable OpenView', 'Open in OpenView']);
});

for (const target of ['.explorer-name', '.resource-icon']) {
  test(`Shift-click selects a range through grid ${target}`, async ({ page, api }) => {
    await setup(page);
    const rows = page.locator('.explorer-item');
    await rows.nth(1).locator(target).click();
    await rows.nth(3).locator(target).click({ modifiers: ['Shift'] });
    await expect(page.locator('.explorer-item.selected')).toHaveCount(3);
    await rows.nth(2).locator(target).click({ modifiers: ['Shift'] });
    await expect(page.locator('.explorer-item.selected')).toHaveCount(2);
    await rows.nth(0).locator(target).click({ modifiers: ['Shift'] });
    await expect(page.locator('.explorer-item.selected')).toHaveCount(2);
  });
}

for (const grid of [true, false]) {
  // List names retain native link navigation; the icon and row space select.
  for (const target of grid ? ['name', 'icon', 'body'] : ['icon', 'body']) {
    test(`Shift-click ${target} extends selection in ${grid ? 'grid' : 'list'} without opening an item`, async ({page, api}) => {
      await setup(page);
      if (!grid) await page.getByRole('button', {name:'List view',exact:true}).click();
      const first = page.locator('[data-resource-id="a"]');
      const last = page.locator('[data-resource-id="c"]');
      await first.locator(grid ? '.explorer-name' : '.resource-icon').click();
      await expect(first).toHaveAttribute("aria-selected", "true");
      const url = page.url();
      const endpoint = target === 'name' ? last.locator(grid ? '.explorer-name' : 'a').first()
        : target === 'icon' ? last.locator('.resource-icon') : last.locator('td').nth(1);
      await endpoint.click({modifiers:['Shift']});
      await expect(page.locator('.explorer-item.selected')).toHaveCount(3);
      await expect(page.getByRole('button', {name:'Delete (3)',exact:true})).toBeVisible();
      expect(page.url()).toBe(url);
      expect(page.context().pages()).toHaveLength(1);
    });
  }
}

test('list view survives a reload, opening a folder and a return from an editor', async ({page, api}) => {
  await setup(page);
  const view = page.locator('.table-scroll');
  const depth = await page.evaluate(() => history.length);
  await page.getByRole('button', {name: 'List view', exact: true}).click();
  await expect(page).toHaveURL(/[?&]view=list/);
  await expect(view).not.toHaveClass(/explorer-grid/);
  // A preference, not a place: switching adds no history entry.
  expect(await page.evaluate(() => history.length)).toBe(depth);
  await page.reload();
  await expect(view).not.toHaveClass(/explorer-grid/);
  await page.locator('[data-resource-id="destination"] .resource-icon').dblclick();
  await expect(page).toHaveURL(/folderId=destination/);
  await expect(page).toHaveURL(/[?&]view=list/);
  await expect(view).not.toHaveClass(/explorer-grid/);
  // An editor returns to the address it was given, and that address keeps the view.
  await page.goto('/dashboard?view=list');
  const href = await page.locator('[data-resource-id="a"] td:first-child a').getAttribute('href');
  const back = new URL(new URL(href, page.url()).searchParams.get('returnTo'));
  expect(back.searchParams.get('view')).toBe('list');
  await page.goto(back.href);
  await expect(view).not.toHaveClass(/explorer-grid/);
  await expect(page.getByRole('button', {name: 'List view', exact: true})).toHaveAttribute('aria-pressed', 'true');
  // Grid is the default and drops the parameter.
  await page.getByRole('button', {name: 'Grid view', exact: true}).click();
  await expect(view).toHaveClass(/explorer-grid/);
  await expect(page).not.toHaveURL(/view=/);
});

const many = Array.from({ length: 40 }, (_, i) => ({
  ...resource,
  "@id": `many-${i}`,
  resourceType: "instance",
  "schema:name": `Listed ${i}`,
}));
for (const grid of [true, false]) {
  test(`the ${grid ? "grid" : "list"} scrolls while the top bar, toolbars and panels stay in place`, async ({ page, api }) => {
    await setup(page, many);
    if (!grid) await page.getByRole("button", { name: "List view", exact: true }).click();
    const view = page.locator(".table-scroll");
    await expect(page.locator(".explorer-item")).toHaveCount(44);
    const fixed = [".topbar", ".table-toolbar", ".explorer-toolbar", ".navigation", ".information", ".paging"];
    const tops = () =>
      page.evaluate((selectors) => selectors.map((s) => document.querySelector(s).getBoundingClientRect().top), fixed);
    expect(await page.evaluate(() => document.documentElement.scrollHeight <= innerHeight)).toBe(true);
    expect(await view.evaluate((el) => el.scrollHeight > el.clientHeight)).toBe(true);
    const before = await tops();
    await page.locator('[data-resource-id="many-0"]').hover();
    await page.mouse.wheel(0, 2000);
    await expect.poll(() => view.evaluate((el) => el.scrollTop)).toBeGreaterThan(0);
    expect(await page.evaluate(() => scrollY)).toBe(0);
    expect(await tops()).toEqual(before);
    const paging = await page.locator(".paging").boundingBox();
    expect(paging.y + paging.height).toBeLessThanOrEqual(page.viewportSize().height);
    if (!grid) {
      const heading = await page.locator("thead th").first().boundingBox();
      expect(Math.round(heading.y)).toBe(Math.round((await view.boundingBox()).y));
    }
  });
}

for (const [name, type, act] of [
  ["press", "pointerdown", (page) => page.mouse.down()],
  ["turn of the wheel", "wheel", (page) => page.mouse.wheel(0, 40)],
  ["key", "keydown", (page) => page.keyboard.press("Shift")],
])
  test(`on a narrow page a ${name} soon after a tap keeps the page where it is`, async ({ page, api }) => {
    await page.setViewportSize({ width: 375, height: 700 });
    await page.clock.install();
    await setup(page, many);
    // The page's time stands still from before the tap until the input has arrived. A busy machine
    // can deliver the input later than the page waits, and the page is then right to have moved.
    await page.clock.pauseAt(await page.evaluate(() => Date.now() + 10_000));
    const item = page.locator('[data-resource-id="many-0"]');
    await item.click();
    await page.evaluate((type) => {
      window.arrived = new Promise((resolve) => addEventListener(type, () => resolve(), { once: true }));
    }, type);
    await act(page);
    await page.evaluate(() => window.arrived);
    // Longer than the page waits before it shows the details of a tapped item.
    await page.clock.runFor(700);
    await expect(page.locator("#workspace-information")).not.toBeFocused();
    await expect(item).toBeInViewport();
    await page.mouse.up();
  });

test("a narrow page scrolls as a whole and a drag still finds the target under the pointer", async ({ page, api }) => {
  await page.setViewportSize({ width: 375, height: 700 });
  await setup(page, many);
  // The Delete action appears once something is selected.
  const item = page.locator('[data-resource-id="many-0"]');
  await item.click();
  // A tap brings the item's details into view a moment later, so the page is scrolled back after that.
  await expect(page.locator("#workspace-information")).toBeFocused();
  const remove = page.locator(".selection-delete");
  await remove.evaluate((el) => el.scrollIntoView({ block: "start" }));
  expect(await page.evaluate(() => scrollY)).toBeGreaterThan(0);
  const source = await item.boundingBox();
  const target = await remove.boundingBox();
  await page.mouse.move(source.x + 20, source.y + source.height - 10);
  await page.mouse.down();
  await page.mouse.move(source.x + 25, source.y + source.height - 15, { steps: 3 });
  await page.mouse.move(target.x + target.width / 2, target.y + target.height / 2, { steps: 12 });
  await expect(remove).toHaveClass(/explorer-delete-target/);
  await page.mouse.move(source.x + 20, source.y + source.height - 10, { steps: 12 });
  await expect(remove).not.toHaveClass(/explorer-delete-target/);
  await page.mouse.up();
  await expect(page.locator("body")).not.toHaveClass(/explorer-dragging/);
});
