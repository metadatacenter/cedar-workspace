import { test, expect, dashboard, action, afterHelpDelay, resource } from "./fixtures.mjs";
import { tabSequence } from "./focus.mjs";
import { tokenStyles, feedbackSpacing } from './overlay-spacing.mjs';

// Check the browser's tooltip timers independently of test-process scheduling under load.
async function pauseHelpClock(page) {
  await page.clock.install({ time: new Date("2026-01-01T00:00:00Z") });
  await page.clock.pauseAt(new Date("2026-01-01T00:00:01Z"));
}

async function hoverForHelp(page, control, label) {
  const tip = page.getByRole("tooltip");
  await control.hover();
  await page.clock.runFor(249);
  await expect(tip).toHaveCount(0);
  await page.clock.runFor(1);
  if (label !== undefined) await expect(tip).toHaveText(label);
  else await expect(tip).toBeVisible();
  return tip;
}

test("workspace icon tooltip text follows Hungarian localization", async ({page, api}) => {
  await page.addInitScript(() => Object.defineProperty(navigator, 'languages', {get: () => ['hu-HU']}));
  await page.goto('/dashboard');
  await expect(page.getByRole('button', {name: 'Listanézet', exact: true})).toBeVisible();
  await pauseHelpClock(page);
  for (const label of ['Listanézet', 'Rácsnézet', 'Munkaterület frissítése']) {
    const tip = await hoverForHelp(page, page.getByRole('button', {name: label, exact: true}), label);
    await tokenStyles(tip, feedbackSpacing);
    await page.keyboard.press('Escape');
    await expect(tip).toHaveCount(0);
  }
});

test("workspace icon controls expose prompt localized help", async ({page, api}) => {
  await dashboard(page);
  await pauseHelpClock(page);
  for (const label of ["Search", "User menu", "Actions menu", "Collapse navigation", "Refresh workspace", "List view", "Grid view", "Collapse information"]) {
    const control = page.locator(`[aria-label="${label}"]`).first();
    await hoverForHelp(page, control, label);
    await page.keyboard.press('Escape');
    await expect(page.getByRole('tooltip')).toHaveCount(0);
  }
  // Angular's menu rendering needs its normal animation-frame clock.
  await page.clock.resume();
  await action(page, 'Rename');
  await page.clock.pauseAt(await page.evaluate(() => Date.now() + 1000));
  await hoverForHelp(page, page.getByRole('button', {name: 'Close dialog', exact: true}), 'Close dialog');
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toBeVisible();
});

test("help appears promptly, stays hoverable, and Escape preserves selection", async ({ page, api }) => {
  await dashboard(page);
  await page.getByRole("button", { name: "Grid view", exact: true }).click();
  const card = page.locator(".explorer-item").first();
  await card.click({ position: { x: 20, y: 90 } });
  const trigger = card.locator(".row-actions > button");
  await expect(trigger).toBeVisible();
  await pauseHelpClock(page);
  const tip = await hoverForHelp(page, trigger, "Actions");
  await expect(trigger).not.toHaveAttribute("title");
  await expect(trigger).toHaveAttribute("aria-describedby", await tip.getAttribute("id"));
  await tip.hover();
  await page.clock.runFor(150);
  await expect(tip).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(tip).toHaveCount(0);
  await expect(card).toHaveClass(/selected/);
  await expect(trigger).not.toHaveAttribute("aria-describedby");
  await page.mouse.move(0, 0);
  await trigger.focus();
  // Exercise actual keyboard focus; programmatic focus after a pointer is not focus-visible in every engine.
  // The clock stays paused, so appearance proves focus opens help immediately without waiting on a timer.
  await tabSequence(page, 1, "Shift+Tab");
  await tabSequence(page, 1);
  await expect(tip).toBeVisible();
  await page.clock.resume();
  await trigger.click();
  await expect(tip).toHaveCount(0);
  await expect(page.locator(".resource-menu")).toBeVisible();
});

test("help closes when the pointer moves away unheard, and when the window loses focus", async ({ page, api }) => {
  await dashboard(page);
  const trigger = page.getByRole("button", { name: "Grid view", exact: true });
  await pauseHelpClock(page);
  const tip = await hoverForHelp(page, trigger, "Grid view");
  // As after the pointer leaves the window and comes back: it moves elsewhere, and the trigger
  // is sent no pointerleave.
  await page.evaluate(() =>
    document.body.dispatchEvent(new PointerEvent("pointermove", { bubbles: true, pointerType: "mouse" })),
  );
  await page.clock.runFor(100);
  await expect(tip).toHaveCount(0);
  await page.mouse.move(0, 0);
  await hoverForHelp(page, trigger, "Grid view");
  await page.evaluate(() => window.dispatchEvent(new Event("blur")));
  await expect(tip).toHaveCount(0);
});

test("short hovers cancel and help also works outside the grid", async ({ page, api }) => {
  await dashboard(page);
  const sort = page.locator("cedar-sort-menu > button");
  await pauseHelpClock(page);
  await sort.hover();
  await page.mouse.move(0, 0);
  await page.clock.runFor(300);
  await expect(page.getByRole("tooltip")).toHaveCount(0);
  await hoverForHelp(page, sort);
  await page.setViewportSize({ width: 375, height: 800 });
  await expect(page.getByRole("tooltip")).toHaveCount(0);
  await page.clock.resume();
  await page.goto("/profile");
  const copy = page.locator(".profile-copy").first();
  await expect(copy).toBeVisible();
  await page.clock.pauseAt(await page.evaluate(() => Date.now() + 1000));
  const tip = await hoverForHelp(page, copy);
  const box = await tip.boundingBox();
  expect(box.x).toBeGreaterThanOrEqual(0);
  expect(box.x + box.width).toBeLessThanOrEqual(375);
  await page.clock.resume();
  await page.goto("/dashboard");
  await expect(tip).toHaveCount(0);
});

test("permission help is visible above the modal and Escape only dismisses help", async ({ page, api }) => {
  await dashboard(page);
  await action(page, "Permissions");
  const dialog = page.getByRole("dialog", { name: "Permissions", exact: true });
  const trigger = dialog.locator("[data-cedar-help]").first();
  await expect(trigger).toBeVisible();
  await pauseHelpClock(page);
  const tip = await hoverForHelp(page, trigger);
  expect(await tip.evaluate(el => {
    const box = el.getBoundingClientRect();
    return document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2) === el;
  })).toBe(true);
  await page.keyboard.press("Escape");
  await expect(tip).toHaveCount(0);
  await expect(dialog).toBeVisible();
});

for (const input of ["click", "tap"])
  test.describe(`a dialog opened by ${input === "tap" ? "a tap" : "a click"}`, () => {
    test.use({ hasTouch: input === "tap" });
    test("shows no help on its close button until the keyboard moves focus there", async ({ page, api }) => {
      await dashboard(page);
      const press = (locator) => (input === "tap" ? locator.tap() : locator.click());
      await press(page.getByRole("button", { name: "Actions for Study metadata" }));
      await press(page.locator(".resource-menu").getByRole("button", { name: "Publish", exact: true }));
      const close = page.locator("dialog[open]").getByRole("button", { name: "Close dialog", exact: true });
      await expect(close).toBeFocused();
      const tip = page.getByRole("tooltip");
      await pauseHelpClock(page);
      await page.clock.runFor(300);
      await expect(tip).toHaveCount(0);
      await tabSequence(page, 1);
      await tabSequence(page, 1, "Shift+Tab");
      await expect(close).toBeFocused();
      await expect(tip).toHaveText("Close dialog");
    });
  });

test("a dialog opened from the keyboard shows no help until focus moves, and one Escape closes it", async ({ page, api }) => {
  await dashboard(page);
  await action(page, "Permissions");
  const dialog = page.getByRole("dialog", { name: "Permissions", exact: true });
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
  const open = async () => {
    await page.getByRole("button", { name: "Actions for Study metadata" }).focus();
    await page.keyboard.press("Enter");
    await page.locator(".resource-menu").getByRole("button", { name: "Permissions", exact: true }).focus();
    await page.keyboard.press("Enter");
    await expect(dialog.getByRole("button", { name: "Close permissions", exact: true })).toBeFocused();
    // Until the roles load, Tab goes from Close to Done, and Shift+Tab then returns to a role that has since loaded.
    await expect(dialog.getByRole("combobox", { name: "User or group" })).toBeEnabled();
  };
  const tip = page.getByRole("tooltip");
  await open();
  await expect(tip).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
  // Help that the person moved to still takes the first Escape.
  await open();
  await tabSequence(page, 1);
  await tabSequence(page, 1, "Shift+Tab");
  await expect(tip).toHaveText("Close permissions");
  await page.keyboard.press("Escape");
  await expect(tip).toHaveCount(0);
  await expect(dialog).toBeVisible();
});

// Focus that a closing dialog hands back to a row's menu button is not a person moving there. Help on
// it would cover the next row's button and take the first press on it.
for (const key of ["Escape", "Enter"])
  test(`a dialog closed with ${key} leaves no help over the next row's menu button`, async ({ page, api }) => {
    const second = { ...resource, "@id": "second", "schema:name": "Tide log" };
    await page.route("**/api/resource/**/contents*", (route) =>
      route.fulfill({ json: { resources: [resource, second], totalCount: 2, pathInfo: [] } }));
    await page.route("**/api/resource/templates/second{,/*}", (route) => route.fulfill({ json: second }));
    await dashboard(page);
    const menus = page.getByRole("button", { name: /^Actions for / });
    const menu = page.locator(".resource-menu");
    await menus.nth(0).click();
    await menu.getByRole("button", { name: "Permissions", exact: true }).click();
    const dialog = page.getByRole("dialog", { name: "Permissions", exact: true });
    const close = dialog.getByRole("button", { name: "Close permissions", exact: true });
    await expect(close).toBeFocused();
    await page.keyboard.press(key);
    await expect(dialog).toHaveCount(0);
    await expect(menus.nth(0)).toBeFocused();
    await afterHelpDelay(page);
    await expect(page.getByRole("tooltip")).toHaveCount(0);
    const next = await menus.nth(1).boundingBox();
    await page.mouse.click(next.x + next.width / 2, next.y + next.height / 2);
    await expect(menu).toBeVisible();
    // The keyboard still brings the help up on a button it moves to.
    await page.keyboard.press("Escape");
    await expect(menu).toHaveCount(0);
    await expect(menus.nth(1)).toBeFocused();
    await tabSequence(page, 1, "Shift+Tab");
    await tabSequence(page, 1);
    await expect(menus.nth(1)).toBeFocused();
    await expect(page.getByRole("tooltip")).toHaveText("Actions");
  });

// A copy button's help waits and stays as every other help does, and Escape closes only the help.
test("copy buttons' help waits, stays while the pointer crosses onto it, and Escape closes only it", async ({ page, api }) => {
  await dashboard(page);
  const row = page.getByRole("row", { name: /^Template Study metadata/ });
  await row.click();
  const copy = page
    .getByRole("complementary", { name: "Resource information" })
    .getByRole("button", { name: "Copy identifier", exact: true });
  await expect(copy).toBeVisible();
  const tip = page.getByRole("tooltip");
  await page.clock.install({ time: new Date("2026-01-01T00:00:00Z") });
  await page.clock.pauseAt(new Date("2026-01-01T00:00:01Z"));
  await copy.hover();
  await page.clock.runFor(249);
  await expect(tip).toHaveCount(0);
  // Angular draws the help at its next frame.
  await page.clock.runFor(50);
  await expect(tip).toHaveText("Copy identifier");
  // The help repeats the button's name, so it does not describe the button as well.
  await expect(copy).not.toHaveAttribute("aria-describedby");
  const box = await tip.boundingBox();
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2, { steps: 4 });
  await page.clock.runFor(300);
  await expect(tip).toBeVisible();
  await page.clock.resume();
  await page.keyboard.press("Escape");
  await expect(tip).toHaveCount(0);
  await expect(row).toHaveAttribute("aria-selected", "true");
});

// Help that says no more than a control's name does not describe the control too.
test("help that repeats a control's name is not also its description", async ({ page, api }) => {
  await dashboard(page);
  const search = page.locator('header [aria-label="Search"]');
  await search.hover();
  await expect(page.getByRole("tooltip")).toHaveText("Search");
  await expect(search).not.toHaveAttribute("aria-describedby");
});
