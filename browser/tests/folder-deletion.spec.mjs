import { comparePixels } from "./browser-tags.mjs";
import { test, expect } from './fixtures.mjs';
import { cedarError, deletionPlan, deletionOwnerRefusal, openFolderDeletion } from './folder-deletion-fixture.mjs';

test('recursive delete inventories every type and sends only the confirmed token after explicit confirmation', async ({page, api}) => {
  let submitted = null;
  const dialog = await openFolderDeletion(page, deletionPlan, route => {
    submitted = route.request().postDataJSON();
    return route.fulfill({json: {status: 'completed', deleted: deletionPlan.counts, remaining: 0, message: 'Deletion completed.'}});
  });
  await expect(dialog.getByText('All instances of these templates are inside this folder and will be deleted first.')).toBeVisible();
  const counts = dialog.locator('.deletion-counts li');
  await expect(counts).toHaveText(['Templates: 1', 'Elements: 1', 'Fields: 1', 'Instances: 2', 'Templates with instances: 1', 'Subfolders: 1']);
  await expect(counts.locator('strong')).toHaveText(['Templates', 'Elements', 'Fields', 'Instances', 'Templates with instances', 'Subfolders']);
  const lines = await counts.evaluateAll(items => items.map(item => item.getBoundingClientRect().top));
  expect(new Set(lines).size).toBe(6);
  await expect(dialog).not.toContainText('Folder count includes');
  await expect(dialog.locator('.inventory-explanation')).toContainText('All instances of these templates are inside this folder and will be deleted first.');
  expect(submitted).toBeNull();
  const inventory = dialog.getByText('View complete inventory', {exact: true});
  await inventory.focus();
  await page.keyboard.press('Enter');
  await page.keyboard.press('Tab');
  await expect(dialog.locator('.deletion-inventory')).toBeFocused();
  await expect(dialog.locator('tbody tr')).toHaveCount(7);
  await expect(dialog.getByText('Record two', {exact: true})).toBeVisible();
  await dialog.getByRole('button', {name: 'Delete', exact: true}).click();
  await expect(dialog).not.toBeVisible();
  await expect(page.locator('.toast')).toHaveText('Deleted.');
  expect(submitted).toEqual({token: deletionPlan.token});
});
test('the delete inventory reports value constraints when present', async ({page, api}) => {
  const plan = structuredClone(deletionPlan);
  plan.counts['value-constraint'] = 1;
  plan.items.push({...plan.items.find(item => item.type === 'field'), id: 'vc', name: 'Specimen identifier', type: 'value-constraint'});
  const dialog = await openFolderDeletion(page, plan);
  await expect(dialog.locator('.deletion-counts li').filter({hasText: 'Value constraints'})).toHaveText('Value constraints: 1');
  await dialog.getByText('View complete inventory', {exact: true}).click();
  await expect(dialog.getByText('Specimen identifier', {exact: true})).toBeVisible();
});
test('an empty folder has zero subfolders and no inventory explanation', async ({page, api}) => {
  const plan = structuredClone(deletionPlan);
  plan.counts = {folder: 1, template: 0, element: 0, field: 0, instance: 0};
  plan.items = [plan.items[0]];
  plan.templatesWithInstances = 0;
  const dialog = await openFolderDeletion(page, plan);
  await expect(dialog.locator('.deletion-counts li').last()).toHaveText('Subfolders: 0');
  await expect(dialog.locator('.inventory-explanation')).toHaveCount(0);
});
for (const blocker of ['permission', 'references']) {
  test(`recursive delete refuses ${blocker} blockers without issuing a deletion`, async ({page, api}) => {
    const plan = structuredClone(deletionPlan); plan.allowed = false;
    if (blocker === 'permission') { plan.restrictedItems = 1; Object.assign(plan.items[4], {id: null, name: null, deletable: false}); }
    else { plan.templatesWithOutsideInstances = 1; plan.instancesOutside = 3; plan.items[2].instancesOutside = 3; }
    const dialog = await openFolderDeletion(page, plan);
    await expect(dialog.getByRole('button', {name: 'Delete', exact: true})).toBeDisabled();
    await expect(dialog.getByRole('alert')).toContainText(blocker === 'permission' ? 'Items without delete permission: 1' : 'Templates with outside instances: 1 (3 instances)');
    await dialog.getByText('View complete inventory', {exact: true}).click();
    if (blocker === 'permission') await expect(dialog.getByText('Restricted item', {exact: true})).toBeVisible();
    await dialog.getByRole('button', {name: 'Cancel', exact: true}).click();
    await expect(dialog).not.toBeVisible();
  });
}
test('stale confirmation requires a refreshed inventory and never retries automatically', async ({page, api}) => {
  let attempts = 0;
  const dialog = await openFolderDeletion(page, deletionPlan, route => {
    attempts++;
    const message = 'The folder changed. Review a new inventory before deleting.';
    return route.fulfill({status: 409, json: cedarError(409, 'CONFLICT', {message, objects: {outcome: {
      status: 'changed', deleted: {folder: 0, template: 0, element: 0, field: 0, instance: 0}, remaining: 7, message,
      code: 'FOLDER_DELETE_CHANGED',
    }}})});
  });
  await dialog.getByRole('button', {name: 'Delete', exact: true}).click();
  await expect(dialog.getByRole('alert')).toContainText('The folder changed');
  await expect(dialog.getByRole('button', {name: 'Delete', exact: true})).toBeDisabled();
  expect(attempts).toBe(1);
  await dialog.getByRole('button', {name: 'Refresh inventory'}).click();
  await expect(dialog.getByRole('button', {name: 'Delete', exact: true})).toBeEnabled();
  expect(attempts).toBe(1);
});
test('a confirmation whose inventory could not be repeated in full asks for a refreshed inventory', async ({page, api}) => {
  let attempts = 0;
  const dialog = await openFolderDeletion(page, deletionPlan, route => {
    attempts++;
    return route.fulfill({status: 409, json: cedarError(409, 'CONFLICT', {
      message: 'The complete inventory could not be checked. Refresh and try again.',
    })});
  });
  await dialog.getByRole('button', {name: 'Delete', exact: true}).click();
  await expect(dialog.getByRole('alert')).toHaveText('The complete inventory could not be checked. Refresh the inventory and try again.');
  await expect(dialog.getByRole('button', {name: 'Delete', exact: true})).toBeDisabled();
  expect(attempts).toBe(1);
  await dialog.getByRole('button', {name: 'Refresh inventory'}).click();
  await expect(dialog.getByRole('button', {name: 'Delete', exact: true})).toBeEnabled();
  expect(attempts).toBe(1);
});
test('partial completion reports confirmed deletions and requires a new inventory', async ({page, api}) => {
  const dialog = await openFolderDeletion(page, deletionPlan, route => route.fulfill({json: {
    status: 'stopped', code: 'FOLDER_DELETE_ARTIFACT_REFUSED', deleted: {...deletionPlan.counts, folder: 0, template: 0, element: 0, field: 0}, remaining: 5, message: 'A template acquired an outside instance.',
  }}));
  await dialog.getByRole('button', {name: 'Delete', exact: true}).click();
  await expect(dialog.getByRole('alert')).toContainText('Deletion stopped');
  await expect(dialog.getByText('Confirmed deletions so far')).toBeVisible();
  await expect(dialog.getByRole('button', {name: 'Delete', exact: true})).toBeDisabled();
});
for (const width of [1440, 375]) {
  test(`recursive delete confirmation layout at ${width}`, async ({page, api}) => {
    await page.setViewportSize({width, height: 1000});
    const dialog = await openFolderDeletion(page);
    await dialog.getByText('View complete inventory', {exact: true}).click();
    const bounds = await dialog.boundingBox();
    expect(bounds.x).toBeGreaterThanOrEqual(0);
    expect(bounds.x + bounds.width).toBeLessThanOrEqual(width);
    await expect(dialog.getByRole('button', {name: 'Delete', exact: true})).toBeInViewport();
    if (comparePixels())
      await expect(dialog).toHaveScreenshot(`recursive-delete-${width}.png`);
  });
}

test('recursive delete dialog scrolls as a single container at 400% zoom (360 by 180)', async ({page, api}) => {
  await page.setViewportSize({width: 360, height: 180});
  const dialog = await openFolderDeletion(page);
  const metrics = await dialog.evaluate((el) => {
    const body = el.querySelector('.deletion-body');
    return {
      dialogOverflowY: getComputedStyle(el).overflowY,
      dialogScrollHeight: el.scrollHeight,
      dialogClientHeight: el.clientHeight,
      bodyHeight: Math.round(body.getBoundingClientRect().height),
    };
  });
  expect(['auto', 'scroll']).toContain(metrics.dialogOverflowY);
  expect(metrics.dialogScrollHeight).toBeGreaterThan(metrics.dialogClientHeight);
  expect(metrics.bodyHeight).toBeGreaterThan(40);
});

test('the focus ring on Refresh inventory clears the line above it at 400% zoom (320 by 225)', async ({page, api}) => {
  await page.setViewportSize({width: 320, height: 225});
  const dialog = await openFolderDeletion(page);
  const refresh = dialog.getByRole('button', {name: 'Refresh inventory', exact: true});
  await dialog.getByRole('button', {name: 'Cancel', exact: true}).focus();
  await page.keyboard.press('Tab');
  await expect(refresh).toBeFocused();
  const {ringTop, lineBottom} = await refresh.evaluate(button => {
    const style = getComputedStyle(button);
    const reach = parseFloat(style.outlineWidth) + parseFloat(style.outlineOffset);
    const above = button.closest('footer').previousElementSibling;
    return {ringTop: button.getBoundingClientRect().top - reach, lineBottom: above.getBoundingClientRect().bottom};
  });
  expect(ringTop).toBeGreaterThanOrEqual(lineBottom);
});

test('a non-owner receives a clear refusal with no deletion action available', async ({page, api}) => {
  const dialog = await openFolderDeletion(page, deletionOwnerRefusal);
  await expect(dialog.getByRole('button', {name: 'Delete', exact: true})).toBeDisabled();
  await expect(dialog.getByRole('alert')).toHaveText('Only the owner of this folder can delete it and its contents.');
  await dialog.getByRole('button', {name: 'Cancel', exact: true}).click();
  await expect(dialog).not.toBeVisible();
});
test('ownership lost after review invalidates the confirmation with the specific refusal', async ({page, api}) => {
  const dialog = await openFolderDeletion(page, deletionPlan, route => route.fulfill({status: 403, json: deletionOwnerRefusal}));
  await dialog.getByRole('button', {name: 'Delete', exact: true}).click();
  await expect(dialog.getByRole('alert')).toHaveText(deletionOwnerRefusal.message);
  await expect(dialog.getByRole('button', {name: 'Delete', exact: true})).toBeDisabled();
});


test('deletion inventory shares Workspace row density while allowing wrapped content', async ({page, api}) => {
  const plan = structuredClone(deletionPlan);
  plan.items[1].name = 'Nested folder with a long descriptive name that must wrap without clipping its contents or hiding the deletion check';
  const dialog = await openFolderDeletion(page, plan);
  await dialog.getByRole('button', {name:'Cancel', exact:true}).click();
  await page.getByRole('button', {name:'List view', exact:true}).click();
  await expect(page.locator('.explorer-grid')).toHaveCount(0);
  const reference = page.locator('.workspace tbody tr').first();
  const referenceHeight = (await reference.boundingBox()).height;
  const referencePadding = await reference.locator('td').first().evaluate(el => getComputedStyle(el).paddingBlock);
  await page.getByRole('button', {name:'Actions for Study folder', exact:true}).click();
  await page.locator('.resource-menu').getByRole('button', {name:'Delete', exact:true}).click();
  await dialog.getByText('View complete inventory', {exact:true}).click();
  const rows = dialog.locator('tbody tr');
  expect(Math.abs((await rows.first().boundingBox()).height - referenceHeight)).toBeLessThanOrEqual(0.5);
  expect(await rows.first().locator('td').first().evaluate(el => getComputedStyle(el).paddingBlock)).toBe(referencePadding);
  await expect(rows.nth(1)).toContainText(plan.items[1].name);
  expect((await rows.nth(1).boundingBox()).height).toBeGreaterThan(referenceHeight);
  await expect(rows.nth(1).locator('td').last()).toHaveText('Eligible');
});

test('pending deletion keeps the dialog and action positions steady', async ({page, api}) => {
  let finish;
  const response = new Promise(resolve => { finish = resolve; });
  const dialog = await openFolderDeletion(page, deletionPlan, async route => {
    await response;
    return route.fulfill({json: {status: 'completed', deleted: deletionPlan.counts, remaining: 0}});
  });
  const remove = dialog.getByRole('button', {name: 'Delete', exact: true});
  const refresh = dialog.getByRole('button', {name: 'Refresh inventory', exact: true});
  const before = await dialog.boundingBox();
  const buttonBefore = await remove.boundingBox();
  await remove.click();
  await expect(remove).toBeDisabled();
  await expect(refresh).toBeVisible();
  await expect(refresh).toBeDisabled();
  expect(await dialog.boundingBox()).toEqual(before);
  expect(await remove.boundingBox()).toEqual(buttonBefore);
  await expect(dialog.getByRole('list', {name: 'Inventory by resource type'})).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(dialog).toBeVisible();
  finish();
  await expect(dialog).not.toBeVisible();
});

for (const corruption of ["count", "duplicate", "cycle", "hidden-blocker", "string-allowed"]) {
  test(`malformed ${corruption} inventory disables deletion and recovers after refresh`, async ({ page, api }) => {
    const plan = structuredClone(deletionPlan);
    const dialog = await openFolderDeletion(page, plan);
    if (corruption === "count") plan.counts.instance = 99;
    if (corruption === "duplicate") plan.items[1].id = plan.items[0].id;
    if (corruption === "cycle") plan.items[1].parentId = plan.items[1].id;
    if (corruption === "hidden-blocker") { plan.items[1].deletable = false; plan.restrictedItems = 1; }
    if (corruption === "string-allowed") plan.allowed = "true";
    await dialog.getByRole("button", { name: "Refresh inventory", exact: true }).click();
    await expect(dialog.getByRole("alert")).toContainText("complete inventory");
    await expect(dialog.getByRole("button", { name: "Delete", exact: true })).toBeDisabled();
    Object.assign(plan, structuredClone(deletionPlan));
    await dialog.getByRole("button", { name: "Refresh inventory", exact: true }).click();
    await expect(dialog.getByRole("button", { name: "Delete", exact: true })).toBeEnabled();
    await expect(dialog.getByRole("alert")).toHaveCount(0);
  });
}
for (const outcome of [{}, { status: "completed", deleted: { ...deletionPlan.counts, instance: 0 }, remaining: 0 }, { status: "stopped", deleted: deletionPlan.counts, remaining: -1 }]) {
  test(`invalid deletion outcome ${JSON.stringify(outcome)} never closes as success or repeats the request`, async ({ page, api }) => {
    let attempts = 0;
    const dialog = await openFolderDeletion(page, deletionPlan, route => { attempts++; return route.fulfill({ json: outcome }); });
    const remove = dialog.getByRole("button", { name: "Delete", exact: true });
    await remove.click();
    await expect(dialog).toBeVisible();
    await expect(dialog.getByRole("alert")).toContainText("may already have been deleted");
    await expect(remove).toBeDisabled(); expect(attempts).toBe(1);
    await dialog.getByRole("button", { name: "Refresh inventory", exact: true }).click();
    await expect(remove).toBeEnabled(); expect(attempts).toBe(1);
  });
}

for (const rootDepth of [3, 12]) {
  test(`a folder at absolute depth ${rootDepth} retains its relative inventory and can be confirmed`, async ({ page, api }) => {
    const plan = structuredClone(deletionPlan);
    plan.items.forEach(item => item.depth += rootDepth);
    let attempts = 0;
    const dialog = await openFolderDeletion(page, plan, route => {
      attempts++; return route.fulfill({ json: { status: "completed", deleted: plan.counts, remaining: 0 } });
    });
    await dialog.getByRole("button", { name: "Delete", exact: true }).click();
    await expect(dialog).not.toBeVisible(); expect(attempts).toBe(1);
  });
}
test('a window resize leaves the open inventory open and focus where it was', async ({page, api}) => {
  const dialog = await openFolderDeletion(page, deletionPlan);
  await dialog.getByText('View complete inventory', {exact: true}).click();
  const inventory = dialog.locator('.deletion-inventory');
  await inventory.focus();
  const size = page.viewportSize();
  await page.setViewportSize({width: size.width - 120, height: size.height});
  await page.evaluate(() => new Promise(requestAnimationFrame));
  await expect(dialog.locator('details')).toHaveJSProperty('open', true);
  await expect(inventory).toBeFocused();
  await expect(dialog.getByRole('row', {name: /Record two/})).toBeVisible();
});
test('explains when blocking outside instances are not visible to the caller', async ({page, api}) => {
  const plan = structuredClone(deletionPlan);
  plan.allowed = false;
  plan.templatesWithOutsideInstances = 1;
  plan.instancesOutside = 1;
  plan.instancesOutsideRestricted = 1;
  plan.items = plan.items.map((item, i) => ({
    ...item,
    instancesOutside: i === 2 ? 1 : 0,
    instancesOutsideRestricted: i === 2 ? 1 : 0,
    accessibleOutsideInstances: [],
  }));
  const dialog = await openFolderDeletion(page, plan);
  await expect(dialog.getByRole('button', {name: 'Delete', exact: true})).toBeDisabled();
  await expect(dialog.getByRole('alert')).toContainText('1 instance, not visible to you');
  await expect(dialog.getByRole('alert')).toContainText('Another user likely created metadata from a shared template');
  const details = dialog.locator('.outside-instances-details');
  await expect(details).toHaveJSProperty('open', true);
  await expect(details.getByRole('link', {name: 'Study template'})).toBeVisible();
  await expect(details).toContainText('1 instance not visible to you');
  await dialog.getByText('View complete inventory', {exact: true}).click();
  await expect(dialog.getByText('1 outside instance (not visible to you)', {exact: true})).toBeVisible();
});
test('lists accessible outside instances with links alongside restricted counts', async ({page, api}) => {
  const plan = structuredClone(deletionPlan);
  plan.allowed = false;
  plan.templatesWithOutsideInstances = 1;
  plan.instancesOutside = 3;
  plan.instancesOutsideRestricted = 1;
  plan.items = plan.items.map((item, i) => ({
    ...item,
    instancesOutside: i === 2 ? 3 : 0,
    instancesOutsideRestricted: i === 2 ? 1 : 0,
    accessibleOutsideInstances: i === 2 ? [
      {
        id: 'https://repo.example/template-instances/ext-1',
        name: 'Outside Record One',
        parentId: 'https://repo.example/folders/other-folder',
        parentName: 'Other Folder',
      },
      {
        id: 'https://repo.example/template-instances/ext-2',
        name: 'Shared Record In Hidden Folder',
        parentId: null,
        parentName: null,
      },
    ] : [],
  }));
  const dialog = await openFolderDeletion(page, plan);
  await expect(dialog.getByRole('alert')).toContainText('3 instances, including 1 not visible to you');
  const details = dialog.locator('.outside-instances-details');
  await expect(details).toHaveJSProperty('open', true);
  await expect(details.getByRole('link', {name: 'Outside Record One'})).toBeVisible();
  await expect(details.getByRole('link', {name: 'Other Folder'})).toHaveAttribute('href', /\/dashboard\?folderId=/);
  await expect(details.getByRole('link', {name: 'Shared Record In Hidden Folder'})).toBeVisible();
  await expect(details).toContainText('+ 1 instance not visible to you');
  await dialog.getByText('View complete inventory', {exact: true}).click();
  await expect(dialog.getByText('3 outside instances (1 not visible to you)', {exact: true})).toBeVisible();
});
