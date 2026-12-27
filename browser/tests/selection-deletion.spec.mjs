import { comparePixels } from "./browser-tags.mjs";
import AxeBuilder from '@axe-core/playwright';
import { test, expect } from './fixtures.mjs';
import { deletionPlan } from './folder-deletion-fixture.mjs';
import { selectionFixture, selectDeletion, selectionResources } from './selection-deletion-fixture.mjs';
for(const grid of [true,false]) test(`selection delete reviews nested folders and artifacts once in ${grid?'grid':'list'}`,async({page,api})=>{
  const writes=await selectionFixture(page);
  await expect(page.getByRole('button',{name:/^Delete \(/})).toHaveCount(0);
  if(!grid) await showList(page);
  const dialog=await selectDeletion(page);
  await expect(dialog).toHaveAccessibleName('Delete selected items (4)?');
  await expect(dialog.getByRole('list',{name:'Selected items'})).toContainText('Study folder');
  await expect(dialog).toContainText('Total items to delete: 8.');
  await expect(dialog).toContainText('This cannot be undone');
  await dialog.getByText('View complete inventory',{exact:true}).click();
  await expect(dialog.locator('tbody tr')).toHaveCount(8);
  expect(writes).toHaveLength(0);
  await dialog.getByRole('button',{name:'Delete',exact:true}).click();
  await expect(dialog).toBeHidden();
  await expect(page.locator('.toast')).toHaveText('Deleted.');
  expect(writes).toEqual([
    {path:'/api/resource/folders/folder/deletion',method:'POST',body:{token:deletionPlan.token},etag:undefined},
    {path:'/api/resource/template-instances/separate',method:'DELETE',body:null,etag:'"content-7"'},
  ]);
  await expect(page.getByRole('button',{name:/^Delete \(/})).toHaveCount(0);
});
test('cancellation returns keyboard focus without changing selection or sending deletes',async({page,api})=>{
  const writes=await selectionFixture(page);const dialog=await selectDeletion(page);
  await expect(dialog.getByRole('button',{name:'Cancel',exact:true})).toBeFocused();
  await page.keyboard.press('Escape');await expect(dialog).toBeHidden();
  await expect(page.getByRole('button',{name:'Delete (4)',exact:true})).toBeFocused();
  expect(writes).toHaveLength(0);
});
test('permission refusal disables the complete selection, with accessible explanation',async({page,api})=>{
  const writes=await selectionFixture(page,{denied:true});const dialog=await selectDeletion(page,['folder','separate']);
  await expect(dialog.getByRole('button',{name:'Delete'})).toBeDisabled();
  await expect(dialog.getByRole('alert')).toContainText('Items without delete permission: 1');
  expect(writes).toHaveLength(0);
});
test('a failure after deleting a folder reports its confirmed contents and does not retry',async({page,api})=>{
  const writes=await selectionFixture(page,{failAt:2});const dialog=await selectDeletion(page,['folder','separate']);
  await dialog.getByRole('button',{name:'Delete'}).click();
  await expect(dialog).toContainText('Confirmed deletions so far');
  // The server refused the record, so nothing of it was deleted, and the dialog says which and why.
  await expect(dialog.getByRole('alert').first()).toHaveText('Separate record: An item changed or its permission changed. Refresh the inventory before continuing.');
  await expect(dialog).not.toContainText('Some items may already have been deleted');
  await expect(dialog.getByRole('button',{name:'Delete'})).toBeDisabled();
  expect(writes).toHaveLength(2);
  await dialog.getByRole('button',{name:'Refresh inventory'}).click();
  await expect(dialog).toContainText('Total items to delete: 1.');
  expect(writes).toHaveLength(2);
});
for(const width of [1440,375]) test(`selection confirmation layout, central styling and accessibility at ${width}`,async({page,api})=>{
  await page.setViewportSize({width,height:1000});await selectionFixture(page);const dialog=await selectDeletion(page);
  await dialog.getByText('View complete inventory',{exact:true}).click();
  const bounds=await dialog.boundingBox();expect(bounds.x).toBeGreaterThanOrEqual(0);expect(bounds.x+bounds.width).toBeLessThanOrEqual(width);
  await expect(dialog.getByRole('button',{name:'Delete'})).toBeInViewport();
  expect((await new AxeBuilder({page}).include('cedar-folder-deletion-dialog').analyze()).violations).toEqual([]);
  const color=await dialog.locator('.destructive-action').evaluate(el=>{
    const probe=document.createElement('span');probe.style.color='var(--cedar-status-error-text)';el.append(probe);
    const colors={actual:getComputedStyle(el).color,expected:getComputedStyle(probe).color};probe.remove();return colors;
  });
  expect(color.actual).toBe(color.expected);
  if(width===375) {
    const inventory=dialog.locator('.deletion-inventory');
    await inventory.evaluate(el=>{el.scrollLeft=el.scrollWidth;});
    await expect(inventory.locator('tbody tr').first().locator('td').last()).toBeInViewport();
    await inventory.evaluate(el=>{el.scrollLeft=0;});
  }
  if(comparePixels()) await expect(dialog).toHaveScreenshot(`selection-delete-${width}.png`);
});

test('individual records share one confirmation and retain content revision guards',async({page,api})=>{
  const writes=await selectionFixture(page);const dialog=await selectDeletion(page,['instance1','separate']);
  await expect(dialog).toContainText('Delete these 2 items permanently? This cannot be undone.');
  await expect(dialog.locator('details, .deletion-counts')).toHaveCount(0);
  await expect(dialog.getByRole('button',{name:'Refresh inventory'})).toHaveCount(0);
  await expect(dialog).not.toContainText('folder');
  await dialog.getByRole('button',{name:'Delete',exact:true}).click();
  await expect(dialog).toBeHidden();
  expect(writes.map(w=>w.method)).toEqual(['DELETE','DELETE']);
  expect(writes.every(w=>w.etag==='"content-7"')).toBe(true);
});

for(const width of [1440,375]) test(`item-only deletion is a simple confirmation at ${width}`,async({page,api})=>{
  await page.setViewportSize({width,height:1000});
  const writes=await selectionFixture(page);const dialog=await selectDeletion(page,['instance1','separate']);
  await expect(dialog).toHaveAccessibleName('Delete');
  await expect(dialog.getByText('Delete these 2 items permanently? This cannot be undone.',{exact:true})).toBeVisible();
  await expect(dialog.locator('details, .deletion-counts')).toHaveCount(0);
  await expect(dialog.getByRole('button',{name:'Refresh inventory'})).toHaveCount(0);
  await expect(dialog.getByRole('button',{name:'Cancel',exact:true})).toBeFocused();
  expect((await dialog.boundingBox()).height).toBeLessThan(250);
  expect((await new AxeBuilder({page}).include('cedar-folder-deletion-dialog').analyze()).violations).toEqual([]);
  // The dialog can open under the pointer that pressed Delete in the toolbar.
  await page.mouse.move(0,0);
  if(comparePixels()) await expect(dialog).toHaveScreenshot(`simple-delete-${width}.png`);
  await page.keyboard.press('Escape');await expect(dialog).toBeHidden();
  expect(writes).toHaveLength(0);
});

// Delete stays disabled while the dialog checks the items, and its content says it is busy then, so
// nothing reads or captures the disabled button as the confirmation's resting state. Once the check
// finishes, Delete shows the destructive style at full strength.
test('a simple confirmation is busy while it checks the items, then offers Delete at full strength',async({page,api})=>{
  const writes=await selectionFixture(page);
  let release;const gate=new Promise(resolve=>{release=resolve;});
  await page.route('**/api/resource/template-instances/separate**',async route=>{await gate;return route.fallback();});
  await page.locator('[data-resource-id="separate"] .resource-icon').click();
  await page.getByRole('button',{name:'Delete (1)',exact:true}).click();
  const dialog=page.getByRole('dialog'),remove=dialog.getByRole('button',{name:'Delete',exact:true});
  await expect(dialog.locator('.deletion-body')).toHaveAttribute('aria-busy','true');
  await expect(remove).toBeDisabled();
  release();
  await expect(dialog.locator('.deletion-body')).toHaveAttribute('aria-busy','false');
  await expect(remove).toBeEnabled();
  // The dialog can open with Delete under the pointer, where it shows its hover style.
  await page.mouse.move(0,0);
  const style=await remove.evaluate(el=>{
    const probe=document.createElement('span');probe.style.color='var(--cedar-status-error-text)';el.append(probe);
    const result={color:getComputedStyle(el).color,expected:getComputedStyle(probe).color,opacity:getComputedStyle(el).opacity};probe.remove();return result;
  });
  expect(style).toEqual({color:style.expected,expected:style.expected,opacity:'1'});
  // Under the pointer it fills with the same red, never with the primary action's color.
  await remove.hover();
  const red=await page.evaluate(()=>{const probe=document.createElement('span');probe.style.color='var(--cedar-status-error-text)';document.body.append(probe);const color=getComputedStyle(probe).color;probe.remove();return color;});
  await expect(remove).toHaveCSS('background-color',red);
  await page.mouse.move(0,0);
  await dialog.getByRole('button',{name:'Cancel',exact:true}).click();
  expect(writes).toHaveLength(0);
});

test('simple item confirmation still refuses missing delete permission',async({page,api})=>{
  const writes=await selectionFixture(page,{denied:true});
  await page.locator('[data-resource-id="separate"] .resource-icon').click();
  await page.getByRole('button',{name:'Delete (1)',exact:true}).click();
  const dialog=page.getByRole('dialog');
  await expect(dialog.getByRole('alert')).toContainText('Items without delete permission: 1');
  await expect(dialog.getByRole('button',{name:'Delete',exact:true})).toBeDisabled();
  await expect(dialog.locator('details, .deletion-counts')).toHaveCount(0);
  await dialog.getByRole('button',{name:'Cancel',exact:true}).click();
  expect(writes).toHaveLength(0);
});

// Angular renders the list a frame after the click resolves. A drag measured before that render
// presses where the table header now sits, which starts a marquee instead of a drag.
async function showList(page) {
  const list=page.getByRole('button',{name:'List view',exact:true});
  await list.click();
  await expect(list).toHaveAttribute('aria-pressed','true');
  await expect(page.locator('.explorer-grid')).toHaveCount(0);
}

async function dragToBin(page, sourceId, selectedIds = []) {
  for (const [index,id] of selectedIds.entries()) {
    await page.locator(`[data-resource-id="${id}"] .resource-icon`).click({modifiers:index ? ['ControlOrMeta'] : []});
  }
  const row=page.locator(`[data-resource-id="${sourceId}"]`);
  // Hovering waits until the icon is stable and receives the pointer; measure it only then.
  await row.locator('.resource-icon').hover();
  const source=await row.locator('.resource-icon').boundingBox();
  await page.mouse.down();
  await page.mouse.move(source.x+source.width/2+10,source.y+source.height/2+10,{steps:3});
  await expect(page.locator('body')).toHaveClass(/explorer-dragging/);
  const bin=page.locator('.selection-delete');
  await expect(bin).toHaveText('');
  await expect(bin.locator('cedar-icon[name="delete"]')).toBeVisible();
  await expect(page.locator('cedar-drag-preview .destination')).toHaveText('Drag onto a folder or the trash icon');
  await expect(page.locator('cedar-drag-preview .destination cedar-icon')).toHaveCount(0);
  await expect(bin).toHaveClass(/explorer-drop-eligible/);
  const destination=await bin.boundingBox();
  await page.mouse.move(destination.x+destination.width/2,destination.y+destination.height/2,{steps:12});
  await expect(bin).toHaveClass(/explorer-delete-target/);
  await expect(page.locator('cedar-drag-preview')).toContainText('Drop to confirm deletion');
  await expect(page.locator('body')).toHaveClass(/explorer-can-drop/);
  // The drop state and CDK's translated preview render separately. Check the final
  // painted geometry before capturing the drag or releasing the pointer.
  await expect.poll(async () => {
    const preview = await page.locator('cedar-drag-preview').boundingBox();
    return preview && {x: preview.x, y: preview.y};
  }).toEqual({x: Math.round(destination.x + destination.width / 2),
              y: Math.round(destination.y + destination.height / 2)});
  await expect(page.getByRole('tooltip')).toHaveCount(0);
}
for (const grid of [true,false]) {
  for(const kind of ['single','multiple','folders']) test(`dropping ${kind} on the bin opens the usual confirmation in ${grid?'grid':'list'}`,async({page,api})=>{
    const writes=await selectionFixture(page);
    if(!grid) await showList(page);
    const ids=kind==='single' ? [] : kind==='multiple' ? ['instance1','separate'] : ['folder','separate'];
    await dragToBin(page,kind==='folders' ? 'folder':'instance1',ids);
    if(comparePixels() && grid && kind==='folders') await expect(page).toHaveScreenshot('bin-drop.png');
    expect(writes).toHaveLength(0);
    await page.mouse.up();
    const dialog=page.getByRole('dialog');
    await expect(dialog).toBeVisible();
    await expect(page.locator('body')).not.toHaveClass(/explorer-dragging/);
    const confirm=dialog.getByRole('button',{name:kind==='folders'?'Delete':'Delete',exact:true});
    await expect(confirm).toBeEnabled();
    if(kind==='folders') await expect(dialog).toContainText('Total items to delete: 8.');
    else await expect(dialog).toContainText(kind==='single' ? 'Delete this item permanently? This cannot be undone.' : 'Delete these 2 items permanently? This cannot be undone.');
    expect(writes).toHaveLength(0);
    await dialog.getByRole('button',{name:'Cancel',exact:true}).click();
    await expect(page.locator('.selection-delete')).toBeFocused();
    expect(writes).toHaveLength(0);
    // The same selection remains available; clicking the bin follows the same path.
    await page.locator('.selection-delete').click();
    await expect(confirm).toBeEnabled();
    await confirm.click();await expect(dialog).toBeHidden();
    expect(writes).toHaveLength(kind==='single'?1:2);
    expect(writes.some(w=>w.path.includes('move-resource'))).toBe(false);
  });
}
test('leaving the bin before releasing cancels the deletion drop',async({page,api})=>{
  const writes=await selectionFixture(page);await dragToBin(page,'instance1');
  await page.mouse.move(20,600,{steps:10});
  await expect(page.locator('.selection-delete')).not.toHaveClass(/explorer-delete-target/);
  await page.mouse.up();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  expect(writes).toHaveLength(0);
});
test('a bin drop checks fresh delete permission before enabling confirmation',async({page,api})=>{
  const writes=await selectionFixture(page,{denied:true});
  await dragToBin(page,'separate');await page.mouse.up();
  const dialog=page.getByRole('dialog');
  await expect(dialog.getByRole('alert')).toContainText('Items without delete permission: 1');
  await expect(dialog.getByRole('button',{name:'Delete',exact:true})).toBeDisabled();
  expect(writes).toHaveLength(0);
  await dialog.getByRole('button',{name:'Cancel',exact:true}).click();
});
test('items with delete permission but no move permission can be dragged to the bin',async({page,api})=>{
  const writes=await selectionFixture(page);
  const deletable={...selectionResources[2],currentUserPermissions:{capabilities:['readResource','deleteResource']}};
  await page.route('**/api/resource/folders/home/contents?*',route=>route.fulfill({json:{resources:[deletable],totalCount:1,pathInfo:[]}}));
  await page.route('**/api/resource/template-instances/instance1/report',route=>route.fulfill({json:deletable}));
  await page.reload();
  await expect(page.locator('.explorer-item')).toHaveCount(1);
  await dragToBin(page,'instance1');await page.mouse.up();
  const dialog=page.getByRole('dialog');
  await expect(dialog.getByRole('button',{name:'Delete',exact:true})).toBeEnabled();
  expect(writes).toHaveLength(0);
  await dialog.getByRole('button',{name:'Delete',exact:true}).click();
  await expect(dialog).toBeHidden();expect(writes).toHaveLength(1);
});

// Items alone have no inventory to refresh, so what their deletion says when it stops points to
// Check again and never to an inventory or a folder.
test('an item-only deletion that is refused says so in words about items',async({page,api})=>{
  const writes=await selectionFixture(page,{failAt:1});const dialog=await selectDeletion(page,['instance1','separate']);
  await dialog.getByRole('button',{name:'Delete',exact:true}).click();
  await expect(dialog.getByRole('alert')).toHaveText('Record one: An item changed or its permission changed. Use Check again before continuing.');
  await expect(dialog).not.toContainText(/inventory|folder/i);
  expect(writes).toHaveLength(1);
  await dialog.getByRole('button',{name:'Check again',exact:true}).click();
  await dialog.getByRole('button',{name:'Delete',exact:true}).click();
  await expect(dialog).toBeHidden();
  expect(writes.map(w=>w.path.split('/').at(-1))).toEqual(['instance1','instance1','separate']);
});
test('an item-only deletion whose outcome is unknown says so in words about items',async({page,api})=>{
  const writes=await selectionFixture(page);
  await page.route('**/api/resource/template-instances/separate',route=>route.request().method()==='DELETE'?route.abort('failed'):route.fallback());
  const dialog=await selectDeletion(page,['instance1','separate']);
  await dialog.getByRole('button',{name:'Delete',exact:true}).click();
  await expect(dialog.getByRole('alert')).toHaveText([
    'Deletion stopped. Some items may already have been deleted, and the number confirmed is shown below. No further selected items were attempted. Use Check again to see what remains before deleting again.',
    'Deletion stopped before every item was deleted. Use Check again before continuing.',
  ]);
  await expect(dialog).not.toContainText(/inventory|folder/i);
  await expect(dialog.getByText('Confirmed deletions so far',{exact:true})).toBeVisible();
  await expect(dialog.getByRole('button',{name:'Check again',exact:true})).toBeVisible();
  expect(writes.map(w=>w.path.split('/').at(-1))).toEqual(['instance1']);
});
// A stop without a reason from the server is said once, by the alert, and not again beneath it.
test('a deletion with a folder that stops without a reason says it stopped once',async({page,api})=>{
  const writes=await selectionFixture(page);
  await page.route('**/api/resource/template-instances/separate',route=>route.request().method()==='DELETE'?route.abort('failed'):route.fallback());
  const dialog=await selectDeletion(page,['folder','separate']);
  await dialog.getByRole('button',{name:'Delete',exact:true}).click();
  await expect(dialog).toContainText('Confirmed deletions so far');
  await expect(dialog.getByText('Deletion stopped before everything was removed. Review a fresh inventory before continuing.',{exact:true})).toHaveCount(1);
  expect(writes.map(w=>w.path.split('/').at(-1))).toEqual(['deletion']);
});
