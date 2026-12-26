import {test, expect} from './fixtures.mjs';

for (const width of [1440, 375]) {
  test(`Workspace return uses one style across pages at ${width}`, async ({page, api}) => {
    await page.setViewportSize({width, height:1000});
    let reference;
    // A page that can hold unsaved edits asks before it is left, so its return is a button.
    const asks = ['groups', 'instances/edit/instance'];
    for (const route of ['groups', 'profile', 'settings', 'privacy', 'instances/edit/instance']) {
      await page.goto('/' + route);
      const control = page.locator('cedar-workspace-return').getByRole(asks.includes(route) ? 'button' : 'link', {name:'Back to Workspace', exact:true});
      await expect(control).toBeVisible();
      await expect(control).toHaveText('Workspace');
      const appearance = await control.evaluate(element => {
        const style = getComputedStyle(element);
        return Object.fromEntries(['color', 'fontSize', 'fontWeight', 'padding', 'gap', 'minHeight', 'display', 'alignItems'].map(key => [key, style[key]]));
      });
      reference ??= appearance;
      expect(appearance).toEqual(reference);
      await expect(control.locator('cedar-icon[name="back"] svg')).toHaveCount(1);
      if (!route.startsWith('instances')) {
        await control.click();
        // The return names nothing, so the dashboard opens with the saved listing preferences.
        await expect(page).toHaveURL(/\/dashboard\?sort=name$/);
      } else {
        await expect(page.getByLabel('Instance name', {exact:true})).toHaveValue('Study record');
        await control.click();
        await expect(page).toHaveURL(/\/dashboard\?/);
      }
    }
  });
}

test('Workspace return leads back to the listing last left in the tab', async ({page, api}) => {
  await page.goto('/dashboard?search=study&view=list&sort=name');
  await expect(page.getByRole('link', {name:'Study metadata', exact:true})).toBeVisible();
  for (const name of ['Categories', 'Groups']) {
    await page.locator('header.topbar summary[aria-label="Actions menu"]').click();
    await page.getByRole('link', {name, exact:true}).click();
    await expect(page.getByRole('heading', {level:1, name, exact:true})).toBeVisible();
    await page.locator('cedar-workspace-return').getByLabel('Back to Workspace', {exact:true}).click();
    await expect(page).toHaveURL(/\/dashboard\?search=study&view=list&sort=name$/);
    await expect(page.getByRole('link', {name:'Study metadata', exact:true})).toBeVisible();
  }
});
