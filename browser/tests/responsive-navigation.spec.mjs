import { test, expect, resource } from './fixtures.mjs';

const names = ['All', 'Users', 'Test User', 'Independent review',
  'Research programme with a very long descriptive folder name for multi-site longitudinal sample collection',
  'Participant specimens and associated environmental metadata wave 2026 international collaboration'];
const pathInfo = names.map((name, i) => ({ ...resource, '@id': `folder-${i}`, resourceType: 'folder', 'schema:name': name }));
const resources = Array.from({ length: 54 }, (_, i) => ({ ...resource, '@id': `record-${i + 1}`, 'schema:name': `Record ${i + 1}` }));

async function listing(page, view) {
  await page.route(/\/api\/resource\/templates\/record-\d+(\/report)?$/, async (route) => {
    const id = new URL(route.request().url()).pathname.match(/record-\d+/)[0];
    await route.fulfill({ json: resources.find((item) => item['@id'] === id) });
  });
  await page.route('**/api/resource/folders/home/contents?**', async (route) => {
    const offset = Number(new URL(route.request().url()).searchParams.get('offset') || 0);
    await route.fulfill({ json: { resources: resources.slice(offset, offset + 50), totalCount: 54, pathInfo } });
  });
  await page.goto(`/dashboard?view=${view}`);
  await expect(page.locator('[data-resource-id="record-1"]')).toBeVisible();
  await expect(page.locator('.table-scroll')).toHaveAttribute('aria-busy', 'false');
}

for (const width of [1440, 768, 375]) test(`grid view and sort controls wrap together at ${width}`, async ({ page, api }, info) => {
  await page.setViewportSize({ width, height: 667 });
  await listing(page, 'grid');
  const toolbar = page.locator('.explorer-toolbar');
  await toolbar.scrollIntoViewIfNeeded();
  const controls = [
    toolbar.getByRole('button', { name: 'List view', exact: true }),
    toolbar.getByRole('button', { name: 'Grid view', exact: true }),
    toolbar.locator('cedar-sort-menu > button'),
  ];
  const boxes = await Promise.all(controls.map(control => control.boundingBox()));
  const centers = boxes.map(box => box.y + box.height / 2);
  expect(Math.max(...centers) - Math.min(...centers)).toBeLessThanOrEqual(1);
  expect(boxes[2].x - boxes[1].x - boxes[1].width).toBeLessThanOrEqual(16);
  expect(boxes[0].x).toBeLessThan(boxes[1].x);
  expect(boxes[2].x + boxes[2].width).toBeLessThanOrEqual(width);
  await page.screenshot({ path: info.outputPath(`grouped-toolbar-${width}.png`) });
  await controls[2].click();
  await expect(page.getByRole('menuitemradio', { name: 'Name', exact: true })).toBeVisible();
  // The menu moves focus to its checked item on the next frame, and the panel holds the Escape
  // handler. An Escape pressed before focus arrives reaches the page and leaves the menu open.
  await expect(toolbar.locator('cedar-sort-menu [role="menuitemradio"][aria-checked="true"]').first()).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(controls[2]).toBeFocused();
});

for (const view of ['list', 'grid']) test(`tablet long path retains a usable ${view} with both panels open`, async ({ page, api }, info) => {
  await page.setViewportSize({ width: 768, height: 667 });
  await listing(page, view);
  await page.locator('[aria-controls="workspace-information"]').click();
  await expect(page.locator('.workspace')).not.toHaveClass(/right-collapsed|left-collapsed/);
  const region = page.locator('.table-scroll');
  expect((await region.boundingBox()).height).toBeGreaterThanOrEqual(240);
  if (view === 'list') {
    // Scroll the listing until its heading reaches paging. The heading stops at the edge of the
    // region the listing scrolls in, above paging's own strip, so neither covers the other.
    await page.locator('.listing-pane').evaluate((pane) => {
      const heading = pane.querySelector('thead').getBoundingClientRect();
      const paging = document.querySelector('.paging').getBoundingClientRect();
      pane.scrollTop += heading.top - paging.top;
    });
    for (const name of ['Previous', 'Next']) {
      const action = page.getByRole('button', { name, exact: true });
      expect(await action.evaluate((button) => {
        const box = button.getBoundingClientRect();
        const top = document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2);
        return top === button || button.contains(top);
      })).toBe(true);
    }
    await page.screenshot({ path: info.outputPath('tablet-paging-over-heading.png') });
  }
  await region.scrollIntoViewIfNeeded();
  await expect(page.locator('[data-resource-id="record-1"]')).toBeInViewport();
  await page.screenshot({ path: info.outputPath(`tablet-long-path-${view}.png`) });
  await page.getByRole('button', { name: 'Next', exact: true }).click();
  await expect(region).toHaveAttribute('aria-busy', 'false');
  await expect(page.locator('[data-resource-id="record-51"]')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Next', exact: true })).toBeDisabled();
});

for (const width of [1440, 768, 375]) for (const view of ['list', 'grid']) {
  test(`settled ${view} pagination and row actions remain reachable at ${width}`, async ({ page, api }, info) => {
    await page.setViewportSize({ width, height: 667 });
    await listing(page, view);
    const region = page.locator('.table-scroll');
    const next = page.getByRole('button', { name: 'Next', exact: true });
    const previous = page.getByRole('button', { name: 'Previous', exact: true });
    await next.click();
    await expect(page.locator('[data-resource-id="record-51"]')).toBeVisible();
    await expect(page.locator('[data-resource-id="record-1"]')).toHaveCount(0);
    await expect(region).toHaveAttribute('aria-busy', 'false');
    await expect(page.locator('.paging')).toContainText('51–54 of 54');
    await expect(next).toBeDisabled();
    await previous.click();
    await expect(page.locator('[data-resource-id="record-1"]')).toBeVisible();
    await expect(region).toHaveAttribute('aria-busy', 'false');
    await expect(page.locator('.paging')).toContainText('1–50 of 54');
    await expect(previous).toBeDisabled();
    const action = page.getByRole('button', { name: 'Actions for Record 1', exact: true });
    if (view === 'list') {
      // The listing holds each row's actions at every width, without scrolling sideways to them.
      expect(await region.evaluate((el) => el.scrollWidth - el.clientWidth)).toBe(0);
    }
    await action.scrollIntoViewIfNeeded();
    await expect(action).toBeInViewport();
    await action.click();
    await expect(page.locator('#resource-menu')).toBeVisible();
    await expect(page.locator('#resource-menu button').first()).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(page.locator('#resource-menu')).toHaveCount(0);
    await page.screenshot({ path: info.outputPath(`settled-actions-${view}-${width}.png`) });
  });
}

test('panels are ruled off beside the listing, and not where a phone stacks them', async ({ page, api }) => {
  await listing(page, 'list');
  const rules = () => page.evaluate(() => ['.navigation', '.information'].map((panel) => {
    const { borderLeftWidth, borderRightWidth } = getComputedStyle(document.querySelector(`.workspace > ${panel}`));
    return `${borderLeftWidth} ${borderRightWidth}`;
  }));
  for (const [width, ruled] of [[1280, ['0px 1px', '1px 0px']], [761, ['0px 1px', '1px 0px']], [760, ['0px 0px', '0px 0px']], [375, ['0px 0px', '0px 0px']]]) {
    await page.setViewportSize({ width, height: 800 });
    await expect.poll(rules, `${width}`).toEqual(ruled);
  }
});

test('phone explicitly opened information receives focus and closing returns to the selected row', async ({ page, api }) => {
  await page.setViewportSize({ width: 375, height: 667 });
  await listing(page, 'list');
  const toggle = page.locator('[aria-controls="workspace-information"]');
  await toggle.click();
  const row = page.locator('[data-resource-id="record-1"]');
  await row.locator('.resource-icon').click();
  await expect(row).toHaveAttribute('aria-selected', 'true');
  await expect(toggle).toHaveAttribute('aria-expanded', 'false');
  await toggle.click();
  await expect(page.locator('#workspace-information')).toBeFocused();
  await expect(page.locator('#information-name')).toBeInViewport();
  await toggle.click();
  await expect(row).toBeFocused();
  await expect(row).toBeInViewport();
});

test('breadcrumb separators share the first line of their full folder name', async ({ page, api }) => {
  await page.setViewportSize({ width: 375, height: 667 });
  await listing(page, 'list');
  await expect(page.locator('.table-toolbar .breadcrumbs a')).toHaveText(names);
  const gaps = await page.locator('.breadcrumb-segment').evaluateAll((segments) => segments.flatMap((segment) => {
    const separator = segment.querySelector('.breadcrumb-separator');
    if (!separator) return [];
    const range = document.createRange();
    range.selectNodeContents(segment.querySelector('a'));
    const firstLine = range.getClientRects()[0];
    return [Math.abs(firstLine.top - separator.getBoundingClientRect().top)];
  }));
  expect(Math.max(...gaps)).toBeLessThanOrEqual(1);
});

test('short breadcrumb links are at least 24 px square at 375 with the New menu open', async ({ page, api }) => {
  await page.setViewportSize({ width: 375, height: 667 });
  await listing(page, 'grid');
  const links = page.locator('.table-toolbar .breadcrumb-segment > a');
  await expect(links).toHaveText(names);
  // What a tap reaches, which spreads over the separators beside a name shorter than that.
  const target = (link) => link.evaluate((el) => {
    const area = getComputedStyle(el, '::after'), box = el.getBoundingClientRect();
    const [width, height] = [parseFloat(area.width), parseFloat(area.height)];
    const [x, y] = [box.x + box.width / 2 - width / 2, box.y + box.height / 2 - height / 2];
    const reached = [[x + 1, y + height / 2], [x + width - 1, y + height / 2], [x + width / 2, y + 1], [x + width / 2, y + height - 1]]
      .every(([left, top]) => document.elementFromPoint(left, top) === el);
    return { x, y, width, height, reached };
  });
  await page.locator('#button-create').click();
  const menu = page.locator('.new-menu nav');
  await expect(menu).toBeVisible();
  for (const link of await links.all()) {
    await link.scrollIntoViewIfNeeded();
    // Scrolling to a link moves the menu too, so both are measured where they then stand.
    const menuBox = await menu.boundingBox();
    const box = await target(link);
    expect(box.reached, `${await link.textContent()} answers a tap over its whole area`).toBe(true);
    expect(box.width).toBeGreaterThanOrEqual(24);
    expect(box.height).toBeGreaterThanOrEqual(24);
    const overlaps = box.x < menuBox.x + menuBox.width && menuBox.x < box.x + box.width
      && box.y < menuBox.y + menuBox.height && menuBox.y < box.y + box.height;
    expect(overlaps, `${await link.textContent()} overlaps the open New menu`).toBe(false);
  }
});

test('a short folder name leaves no gap before the next separator on a phone', async ({ page, api }) => {
  const short = ['All', 'A', 'B2', 'Reports'];
  await page.setViewportSize({ width: 375, height: 667 });
  await listing(page, 'list');
  await page.route('**/api/resource/folders/home/contents?**', (route) => route.fulfill({ json: { resources, totalCount: 54,
    pathInfo: short.map((name, i) => ({ ...resource, '@id': `folder-${i}`, resourceType: 'folder', 'schema:name': name })) } }));
  await page.reload();
  await expect(page.locator('.table-toolbar .breadcrumbs a')).toHaveText(short);
  const gaps = await page.locator('.breadcrumbs').first().evaluate((trail) => {
    const names = [...trail.querySelectorAll('.breadcrumb-segment > a')], separators = [...trail.querySelectorAll('.breadcrumb-separator')];
    const text = (el) => { const range = document.createRange(); range.selectNodeContents(el); return range.getBoundingClientRect(); };
    return separators.map((separator, i) => [separator.getBoundingClientRect().left - text(names[i]).right, text(names[i + 1]).left - separator.getBoundingClientRect().right]);
  });
  for (const gap of gaps.flat()) expect(Math.abs(gap)).toBeLessThanOrEqual(1);
});

// The panels stack below 761 px, so the listing is narrowest at 761 px and again on a small window.
for (const language of ['English', 'Hungarian']) for (const view of ['list', 'grid']) for (const width of [550, 562, 578, 586, 600, 760, 761, 778, 786, 840, 841]) test(`the ${view} view's toolbar stays on one row at ${width} in ${language}`, async ({ page, api }) => {
  if (language === 'Hungarian') await page.addInitScript(() => Object.defineProperty(navigator, 'languages', { get: () => ['hu-HU'] }));
  await page.setViewportSize({ width, height: 800 });
  await listing(page, view);
  const information = page.locator('[aria-controls="workspace-information"]');
  if (await information.getAttribute('aria-expanded') === 'true') await information.click();
  await expect(information).toHaveAttribute('aria-expanded', 'false');
  const oneRow = async () => {
    const { middles, more } = await page.locator('.explorer-toolbar').evaluate((bar) => {
      const middle = (el) => { const box = el.getBoundingClientRect(); return box.top + box.height / 2; };
      return { middles: [...bar.querySelectorAll('.standing cedar-filter-chip, .version-filter, .selection-actions, .explorer-view-controls')].map(middle),
        more: middle(bar.querySelector('[data-chip="more"]')) };
    });
    expect(middles).toHaveLength(5);
    expect(Math.max(...middles) - Math.min(...middles)).toBeLessThanOrEqual(1);
    // More filters stands on that row where there is room for it, and wraps beneath the filters where there is not.
    expect(more).toBeGreaterThanOrEqual(Math.min(...middles) - 1);
  };
  await oneRow();
  // The version filter grows with its choice, and the latest version is the longer one.
  const choice = page.locator('.version-choice-label'), all = await choice.textContent();
  await page.locator('.version-filter select').selectOption('latest');
  await expect(choice).not.toHaveText(all.trim());
  await oneRow();
});

test('tablet central scrolling keeps filter actions reachable with both panels open', async ({ page, api }) => {
  await page.setViewportSize({ width: 768, height: 667 });
  await listing(page, 'list');
  await page.locator('[aria-controls="workspace-information"]').click();
  await page.locator('cedar-resource-filters').getByRole('button', { name: 'Last modified', exact: true }).click();
  const popup = page.getByRole('dialog', { name: 'Filter by last modified' });
  await popup.getByRole('button', { name: 'Last 30 days', exact: true }).click();
  const apply = popup.getByRole('button', { name: 'Apply', exact: true });
  await apply.scrollIntoViewIfNeeded();
  await expect(apply).toBeInViewport({ ratio: 1 });
  expect(await page.locator('.workspace > main').evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
  await apply.click();
  await expect(popup).toHaveCount(0);
});

// Names and versions as long as stored resources carry, so the columns take their full width.
const wide = Array.from({ length: 54 }, (_, i) => ({ ...resource, '@id': `record-${i + 1}`, 'pav:version': '12.10.3',
  'bibo:status': 'bibo:published', 'schema:name': `Record ${i + 1} - Long resource title for the international research collection` }));
async function wideListing(page) {
  await page.route(/\/api\/resource\/templates\/record-\d+(\/report)?$/, async (route) => {
    const id = new URL(route.request().url()).pathname.match(/record-\d+/)[0];
    await route.fulfill({ json: wide.find((item) => item['@id'] === id) });
  });
  await page.route('**/api/resource/folders/home/contents?**', (route) =>
    route.fulfill({ json: { resources: wide.slice(0, 50), totalCount: 54, pathInfo } }));
  await page.goto('/dashboard?view=list');
  await expect(page.locator('[data-resource-id="record-1"]')).toBeVisible();
  await expect(page.locator('.table-scroll')).toHaveAttribute('aria-busy', 'false');
}

test('a tablet list with the information panel closed keeps every column and row action in view', async ({ page, api }) => {
  await page.setViewportSize({ width: 768, height: 667 });
  await wideListing(page);
  await expect(page.locator('.workspace')).toHaveClass(/right-collapsed/);
  await expect(page.locator('.workspace')).not.toHaveClass(/left-collapsed/);
  const region = page.locator('.table-scroll');
  expect(await region.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
  const edge = await region.boundingBox();
  for (const control of [page.locator('thead cedar-sort-menu button').first(),
    ...[1, 2, 3].map((n) => page.getByRole('button', { name: `Actions for Record ${n} - Long resource title for the international research collection`, exact: true }))]) {
    const box = await control.boundingBox();
    expect(box.x).toBeGreaterThanOrEqual(edge.x);
    expect(box.x + box.width).toBeLessThanOrEqual(edge.x + edge.width + 0.5);
  }
  for (const heading of await page.locator('thead th').all())
    expect(await heading.evaluate((el) => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
});

test('with both tablet panels open, paging has a strip of its own beneath the scrolling listing', async ({ page, api }) => {
  await page.setViewportSize({ width: 768, height: 667 });
  await listing(page, 'list');
  await page.locator('[aria-controls="workspace-information"]').click();
  await expect(page.locator('.workspace')).not.toHaveClass(/right-collapsed|left-collapsed/);
  const geometry = await page.evaluate(() => {
    let scroller = document.querySelector('.explorer-toolbar').parentElement;
    while (scroller && !/auto|scroll/.test(getComputedStyle(scroller).overflowY)) scroller = scroller.parentElement;
    const paging = document.querySelector('.paging');
    return { holdsPaging: scroller.contains(paging), bottom: scroller.getBoundingClientRect().bottom,
      paging: paging.getBoundingClientRect().top };
  });
  expect(geometry.holdsPaging).toBe(false);
  expect(geometry.bottom).toBeLessThanOrEqual(geometry.paging + 0.5);
  await expect(page.locator('.paging')).toBeInViewport({ ratio: 1 });
  const reachable = (locator) => locator.evaluate((el) => {
    const box = el.getBoundingClientRect();
    const top = document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2);
    return top === el || el.contains(top);
  });
  for (const control of [page.getByRole('button', { name: 'List view', exact: true }),
    page.getByRole('button', { name: 'Grid view', exact: true }), page.locator('thead th button').first()]) {
    await control.scrollIntoViewIfNeeded();
    expect(await reachable(control)).toBe(true);
  }
});

for (const panels of ['information', 'both']) test(`with the information panel open on a tablet (${panels}), the row actions stay at the listing's right edge`, async ({ page, api }) => {
  await page.setViewportSize({ width: 768, height: 667 });
  await wideListing(page);
  await page.locator('[aria-controls="workspace-information"]').click();
  if (panels === 'information') await page.locator('[aria-controls="workspace-navigation"]').click();
  await expect(page.locator('.workspace')).not.toHaveClass(/right-collapsed/);
  const region = page.locator('.table-scroll');
  // The table is still wider than the listing and scrolls sideways beneath the pinned column.
  expect(await region.evaluate((el) => el.scrollWidth > el.clientWidth)).toBe(true);
  const reachable = (locator) => locator.evaluate((el) => {
    const box = el.getBoundingClientRect();
    const top = document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2);
    return top === el || el.contains(top);
  });
  const name = (n) => `Record ${n} - Long resource title for the international research collection`;
  const controls = [page.locator('thead cedar-sort-menu button').first(),
    ...[1, 2].map((n) => page.getByRole('button', { name: `Actions for ${name(n)}`, exact: true }))];
  // With both panels open the path fills the pane above the table, so bring the table into view, as a user scrolls to it.
  await region.evaluate((el) => el.scrollIntoView({ block: 'start' }));
  for (const position of ['start', 'end']) {
    await region.evaluate((el, position) => { el.scrollLeft = position === 'end' ? el.scrollWidth : 0; }, position);
    const edge = await region.evaluate((el) => { const box = el.getBoundingClientRect(); return { left: box.left, right: box.left + el.clientWidth }; });
    for (const control of controls) {
      const box = await control.boundingBox();
      expect(box.x).toBeGreaterThanOrEqual(edge.left);
      expect(box.x + box.width).toBeLessThanOrEqual(edge.right + 0.5);
      expect(await reachable(control)).toBe(true);
    }
  }
  // A row's open menu stays above the pinned cells of the rows beneath it.
  await region.evaluate((el) => { el.scrollLeft = 0; });
  await controls[1].click();
  const menu = page.locator('#resource-menu');
  await expect(menu).toBeVisible();
  for (const item of await menu.getByRole('button').all()) expect(await reachable(item)).toBe(true);
});

// Were the toolbar to grow when Delete appears, the listing would drop between the two clicks of a
// double-click, and the second would reach the item above. A narrower window opens the information
// panel on selection, which moves the listing for that reason alone.
for (const width of [1440, 1280, 1180]) test(`selecting an item leaves the listing where it is at ${width}`, async ({ page, api }) => {
  await page.setViewportSize({ width, height: 900 });
  await listing(page, 'list');
  const toolbar = page.locator('.explorer-toolbar');
  const remove = toolbar.locator('.selection-delete');
  await expect(remove).toHaveCount(0);
  const place = await toolbar.locator('.selection-actions').evaluate((el) => el.getBoundingClientRect().width);
  const second = page.locator('[data-resource-id="record-2"]');
  const before = await second.boundingBox();
  await page.mouse.click(before.x + before.width / 3, before.y + before.height / 2);
  await expect(second).toHaveAttribute('aria-selected', 'true');
  await expect(remove).toBeVisible();
  expect(await second.boundingBox()).toEqual(before);
  const [left, right] = [await toolbar.locator('.selection-move').boundingBox(), await remove.boundingBox()];
  expect(right.x + right.width - left.x).toBeCloseTo(place, 0);
});

// Selecting a row adds Move and Delete beside the filters. The view switch stays on that row while the
// filters, both buttons and the switch fit, and moves below the filters only when they do not.
for (const width of [900, 768, 375]) test(`the view switch stays beside the filters and Delete at ${width} unless they do not fit`, async ({ page, api }) => {
  await page.setViewportSize({ width, height: 667 });
  await listing(page, 'list');
  const toolbar = page.locator('.explorer-toolbar');
  const middle = async (locator) => { const box = await locator.boundingBox(); return box.y + box.height / 2; };
  const filter = toolbar.locator('cedar-filter-chip button').first();
  const list = toolbar.getByRole('button', { name: 'List view', exact: true });
  await page.locator('[data-resource-id="record-1"] .resource-icon').click();
  const remove = toolbar.getByRole('button', { name: 'Delete (1)', exact: true });
  await expect(remove).toBeVisible();
  // The information panel takes the room at a tablet width; the navigation stays open.
  const information = page.locator('[aria-controls="workspace-information"]');
  if (await information.getAttribute('aria-expanded') === 'true') await information.click();
  await expect(information).toHaveAttribute('aria-expanded', 'false');
  if (width >= 768) {
    expect(Math.abs(await middle(list) - await middle(filter))).toBeLessThanOrEqual(1);
    expect(Math.abs(await middle(remove) - await middle(filter))).toBeLessThanOrEqual(1);
  } else {
    // At 375 the filters fill the rows above, so Delete and the switch share the next one.
    expect(await middle(list) - await middle(filter)).toBeGreaterThan(20);
    expect(Math.abs(await middle(remove) - await middle(list))).toBeLessThanOrEqual(1);
  }
  const box = await list.boundingBox();
  expect(box.x + box.width).toBeLessThanOrEqual(width);
});

test('selected row sticky actions cell keeps selected surface color even while hovered', async ({ page, api }) => {
  await page.setViewportSize({ width: 375, height: 667 });
  await listing(page, 'list');
  const row = page.locator('[data-resource-id="record-1"]');
  await row.locator('.resource-icon').click();
  await expect(row).toHaveClass(/selected/);
  await row.hover();
  const colors = await row.evaluate((tr) => ({
    rowBg: getComputedStyle(tr).backgroundColor,
    pinnedVar: getComputedStyle(tr.querySelector('td:last-child')).getPropertyValue('--pinned-row').trim(),
    selectedToken: getComputedStyle(document.documentElement).getPropertyValue('--cedar-surface-selected').trim(),
  }));
  expect(colors.pinnedVar).toBe(colors.selectedToken);
});

test('Hungarian Modified column header stays uncovered by the sticky actions header at 320 px', async ({ page, api }) => {
  await page.addInitScript(() => localStorage.setItem('cedar.language', 'hu'));
  await page.setViewportSize({ width: 320, height: 568 });
  await listing(page, 'list');
  const boxes = await page.evaluate(() => {
    const modified = document.querySelector('thead th:nth-child(2) button').getBoundingClientRect();
    const actions = document.querySelector('thead th:last-child').getBoundingClientRect();
    return { modifiedRight: Math.round(modified.right), actionsLeft: Math.round(actions.left) };
  });
  expect(boxes.modifiedRight).toBeLessThanOrEqual(boxes.actionsLeft);
});
