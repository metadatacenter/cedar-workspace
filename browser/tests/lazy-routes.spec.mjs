import { readFileSync } from 'node:fs';
import { basename } from 'node:path';
import { test, expect } from './fixtures.mjs';

// The build's module graph stays beside the build, which the test server serves, and is not staged.
const stats = JSON.parse(readFileSync(new URL('../../.workspace-build/browser-stats.json', import.meta.url)));
const routeScripts = Object.entries(stats.outputs)
  .filter(([, output]) => /src\/app\/(groups|profile|settings|privacy|logout)\.ts$/.test(output.entryPoint ?? ''))
  .map(([file]) => basename(file));
const hungarianScript = Object.entries(stats.outputs)
  .find(([, output]) => /src\/assets\/i18n\/hu\.json$/.test(output.entryPoint ?? ''))?.[0];

test('account screens and inactive locale stay out of the dashboard download and load when needed', async ({ page, api }) => {
  expect(routeScripts).toHaveLength(5);
  expect(hungarianScript).toBeTruthy();
  const scripts = new Set();
  page.on('request', request => { if (request.resourceType() === 'script') scripts.add(basename(new URL(request.url()).pathname)); });
  await page.goto('/dashboard');
  await expect(page.getByText('Study metadata', { exact: true }).first()).toBeVisible();
  expect(routeScripts.filter(file => scripts.has(file))).toEqual([]);
  expect(scripts.has(basename(hungarianScript))).toBe(false);
  await page.goto('/groups');
  await expect(page.getByRole('tab', { name: 'Manage groups', exact: true })).toBeVisible();
  expect(routeScripts.filter(file => scripts.has(file))).toHaveLength(1);
});

test('Hungarian locale loads its translation chunk on demand', async ({ page, api }) => {
  expect(hungarianScript).toBeTruthy();
  await page.addInitScript(() => Object.defineProperty(navigator, 'languages', { get: () => ['hu-HU'] }));
  const scripts = new Set();
  page.on('request', request => { if (request.resourceType() === 'script') scripts.add(basename(new URL(request.url()).pathname)); });
  await page.goto('/dashboard');
  await expect(page.locator('html')).toHaveAttribute('lang', 'hu');
  await expect(page.getByText('Study metadata', { exact: true }).first()).toBeVisible();
  expect(scripts.has(basename(hungarianScript))).toBe(true);
});
