import { test, expect, dashboard, action, afterHelpDelay } from "./fixtures.mjs";
import { tabSequence } from "./focus.mjs";
import { tokenStyles, feedbackSpacing } from './overlay-spacing.mjs';

test("workspace icon tooltip text follows Hungarian localization", async ({page, api}) => {
  await page.addInitScript(() => Object.defineProperty(navigator, 'languages', {get: () => ['hu-HU']}));
  await page.goto('/dashboard');
  for (const label of ['Listanézet', 'Rácsnézet', 'Munkaterület frissítése']) {
    await page.getByRole('button', {name: label, exact: true}).hover();
    await expect(page.getByRole('tooltip')).toHaveText(label, {timeout: 700});
    await tokenStyles(page.getByRole('tooltip'), feedbackSpacing);
    await page.keyboard.press('Escape');
  }
});

test("workspace icon controls expose prompt localized help", async ({page, api}) => {
  await dashboard(page);
  // Check the browser's delay, independently of test-process scheduling under load.
  await page.clock.install({time: new Date('2026-01-01T00:00:00Z')});
  await page.clock.pauseAt(new Date('2026-01-01T00:00:01Z'));
  const tip = page.getByRole('tooltip');
  const promptHelp = async (control, label) => {
    await control.hover();
    await page.clock.runFor(249);
    await expect(tip).toHaveCount(0);
    await page.clock.runFor(1);
    await expect(tip).toHaveText(label);
  };
  for (const label of ["Search", "User menu", "Actions menu", "Collapse navigation", "Refresh workspace", "List view", "Grid view", "Collapse information"]) {
    const control = page.locator(`[aria-label="${label}"]`).first();
    await promptHelp(control, label);
    await page.keyboard.press('Escape');
    await expect(page.getByRole('tooltip')).toHaveCount(0);
  }
  // Angular's menu rendering needs its normal animation-frame clock.
  await page.clock.resume();
  await action(page, 'Rename');
  await page.clock.pauseAt(await page.evaluate(() => Date.now() + 1000));
  await promptHelp(page.getByRole('button', {name: 'Close dialog', exact: true}), 'Close dialog');
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toBeVisible();
});

test("help appears promptly, stays hoverable, and Escape preserves selection", async ({ page, api }) => {
  await dashboard(page);
  await page.getByRole("button", { name: "Grid view", exact: true }).click();
  const card = page.locator(".explorer-item").first();
  await card.click({ position: { x: 20, y: 90 } });
  const trigger = card.locator(".row-actions > button");
  await trigger.hover();
  const tip = page.getByRole("tooltip");
  await expect(tip).toHaveText("Actions", { timeout: 700 });
  await expect(trigger).not.toHaveAttribute("title");
  await expect(trigger).toHaveAttribute("aria-describedby", await tip.getAttribute("id"));
  await tip.hover();
  await expect(tip).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(tip).toHaveCount(0);
  await expect(card).toHaveClass(/selected/);
  await expect(trigger).not.toHaveAttribute("aria-describedby");
  await page.mouse.move(0, 0);
  await trigger.focus();
  // Exercise actual keyboard focus; programmatic focus after a pointer is not focus-visible in every engine.
  await tabSequence(page, 1, "Shift+Tab");
  await tabSequence(page, 1);
  await expect(tip).toBeVisible({ timeout: 300 });
  await trigger.click();
  await expect(tip).toHaveCount(0);
  await expect(page.locator(".resource-menu")).toBeVisible();
});

test("help closes when the pointer moves away unheard, and when the window loses focus", async ({ page, api }) => {
  await dashboard(page);
  const trigger = page.getByRole("button", { name: "Grid view", exact: true });
  const tip = page.getByRole("tooltip");
  await trigger.hover();
  await expect(tip).toHaveText("Grid view", { timeout: 700 });
  // As after the pointer leaves the window and comes back: it moves elsewhere, and the trigger
  // is sent no pointerleave.
  await page.evaluate(() =>
    document.body.dispatchEvent(new PointerEvent("pointermove", { bubbles: true, pointerType: "mouse" })),
  );
  await expect(tip).toHaveCount(0);
  await page.mouse.move(0, 0);
  await trigger.hover();
  await expect(tip).toHaveText("Grid view", { timeout: 700 });
  await page.evaluate(() => window.dispatchEvent(new Event("blur")));
  await expect(tip).toHaveCount(0);
});

test("short hovers cancel and help also works outside the grid", async ({ page, api }) => {
  await dashboard(page);
  const sort = page.locator("cedar-sort-menu > button");
  await sort.hover();
  await page.mouse.move(0, 0);
  await afterHelpDelay(page);
  await expect(page.getByRole("tooltip")).toHaveCount(0);
  await sort.hover();
  await expect(page.getByRole("tooltip")).toBeVisible({ timeout: 700 });
  await page.setViewportSize({ width: 375, height: 800 });
  await expect(page.getByRole("tooltip")).toHaveCount(0);
  await page.goto("/profile");
  const copy = page.locator(".profile-copy").first();
  await copy.hover();
  const tip = page.getByRole("tooltip");
  await expect(tip).toBeVisible({ timeout: 700 });
  const box = await tip.boundingBox();
  expect(box.x).toBeGreaterThanOrEqual(0);
  expect(box.x + box.width).toBeLessThanOrEqual(375);
  await page.goto("/dashboard");
  await expect(tip).toHaveCount(0);
});

test("permission help is visible above the modal and Escape only dismisses help", async ({ page, api }) => {
  await dashboard(page);
  await action(page, "Permissions…");
  const dialog = page.getByRole("dialog", { name: "Permissions", exact: true });
  const trigger = dialog.locator("[data-cedar-help]").first();
  await trigger.hover();
  const tip = page.getByRole("tooltip");
  await expect(tip).toBeVisible({ timeout: 700 });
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
      await afterHelpDelay(page);
      await expect(tip).toHaveCount(0);
      await tabSequence(page, 1);
      await tabSequence(page, 1, "Shift+Tab");
      await expect(close).toBeFocused();
      await expect(tip).toHaveText("Close dialog", { timeout: 300 });
    });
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
