import { test, expect, dashboard, resource } from "./fixtures.mjs";

/**
 * Whether Workspace keeps its text whole under Firefox's text-only zoom at 200%, which enlarges text
 * and leaves every length in pixels as it was. Two preferences make Firefox apply it itself, so
 * nothing here is emulated. No other engine has them, so the configuration runs this file in the
 * Firefox project alone.
 */
const SCALE = 2;
test.use({
  launchOptions: [
    async ({ launchOptions }, use) =>
      use({
        ...launchOptions,
        // The scale the operating system would ask for, applied to text rather than to the page.
        firefoxUserPrefs: {
          "ui.textScaleFactor": 100 * SCALE,
          "browser.display.os-zoom-behavior": 2,
        },
      }),
    { scope: "worker" },
  ],
});

/** A preference Firefox no longer reads would leave the text at its size and every check passing. */
async function expectTextZoom(page) {
  const size = await page.evaluate(() => {
    const probe = document.createElement("span");
    probe.style.fontSize = "10px";
    document.body.append(probe);
    const drawn = parseFloat(getComputedStyle(probe).fontSize);
    probe.remove();
    return drawn;
  });
  expect(size, "10px text as Firefox draws it").toBe(10 * SCALE);
}

for (const width of [1440, 1280, 1024, 800])
  for (const panel of ["open", "closed"])
    test(`the list view shows whole names at ${width} px with the information panel ${panel}`, async ({
      page,
      api,
    }) => {
      await page.setViewportSize({ width, height: 800 });
      await dashboard(page);
      await expectTextZoom(page);
      if (panel === "open") {
        await page
          .locator('[data-resource-id="template"] .resource-icon')
          .click();
        await expect(page.locator(".information h2")).toHaveText(
          resource["schema:name"],
        );
      }
      const name = page.locator("#resource-name-0");
      await expect(name).toHaveText(resource["schema:name"]);
      const drawn = await name.evaluate((box) => {
        const range = document.createRange();
        range.selectNodeContents(box);
        return {
          cut: [
            box.scrollWidth - box.clientWidth,
            box.scrollHeight - box.clientHeight,
          ],
          lines: new Set(
            [...range.getClientRects()].map(({ top }) => Math.round(top)),
          ).size,
        };
      });
      expect(
        Math.max(...drawn.cut),
        "pixels of the name beyond its box",
      ).toBeLessThanOrEqual(1);
      // One line for each of its two words at most, so no word is broken.
      expect(drawn.lines, "lines the name takes").toBeLessThanOrEqual(2);
      await expect(
        page.getByRole("button", {
          name: "Actions for Study metadata",
          exact: true,
        }),
      ).toBeInViewport({ ratio: 0.99 });
    });
