import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import AxeBuilder from "@axe-core/playwright";

const require = createRequire(import.meta.url);
const AXE_INJECT_SCRIPT =
  readFileSync(require.resolve("axe-core/axe.min.js"), "utf8") +
  ";window.axe.configure({allowedOrigins:['<same_origin>'],branding:{application:'playwright'}});";
import { test, expect, dashboard, action, filterScreens } from "./fixtures.mjs";

const LABEL_IN_NAME = "label-content-name-mismatch";
// A page has one banner and one footer. A dialog's own must not count as a second.
const LANDMARKS = ["landmark-no-duplicate-banner", "landmark-no-duplicate-contentinfo", "landmark-unique"];

/**
 * axe's verdict on the page: the rules that fail, and the results it could not decide.
 *
 * The rules are every rule axe-core tags for WCAG 2.0, 2.1 and 2.2 at levels A and AA, and Label
 * in Name. Label in Name, WCAG 2.1's criterion 2.5.3, needs a control's accessible name to contain
 * the text it shows. axe-core's rule for it is experimental, and a tag selection leaves experimental
 * rules out, so it runs by name, as in the designer's, the term picker's and CEE's gates. The rules
 * for landmarks, by which a screen reader moves around the page, have no WCAG tag and run by name too.
 */
async function audit(page, exclude = [], within = null) {
  // Inject axe.min.js once per document and run in-page when no non-excluded child frames exist.
  const tags = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"];
  const rules = Object.fromEntries([LABEL_IN_NAME, ...LANDMARKS].map((rule) => [rule, { enabled: true }]));
  const context = exclude.length || within ? { ...(exclude.length ? { exclude: [...exclude] } : {}), ...(within ? { include: [within] } : {}) } : null;
  const runOptions = { runOnly: { type: "tag", values: tags }, rules, resultTypes: ["violations", "incomplete"] };
  if (!(await page.evaluate(() => typeof window.axe?.run === "function"))) {
    await page.evaluate(AXE_INJECT_SCRIPT);
  }
  const hasFrames = (await page.evaluate((ctx) => window.axe.utils.getFrameContexts(ctx ?? document).length, context)) > 0;
  let verdict;
  if (!hasFrames) {
    verdict = await page.evaluate(({ ctx, opts }) => window.axe.run(ctx ?? document, opts), { ctx: context, opts: runOptions });
  } else {
    const builder = new AxeBuilder({ page })
      .options({ rules, resultTypes: ["violations", "incomplete"] })
      .withTags(tags);
    for (const selector of exclude) builder.exclude(selector);
    if (within) builder.include(within);
    verdict = await builder.analyze();
  }
  const evaluated = [verdict.passes, verdict.violations, verdict.incomplete, verdict.inapplicable].flat();
  expect(evaluated.some(result => result.id === LABEL_IN_NAME), `${LABEL_IN_NAME} did not run`).toBe(true);
  return {
    violations: verdict.violations,
    undecided: verdict.incomplete.flatMap((result) =>
      result.nodes.map((node) => ({ rule: result.id, node })),
    ),
  };
}

async function route(page, address) {
  await page.goto(address);
  await expect(page.locator("main").first()).toBeVisible();
  await expect(page.getByText("Loading…", { exact: true })).toHaveCount(0);
  await expect(page.locator('[aria-busy="true"]')).toHaveCount(0);
}
async function selected(page) {
  await dashboard(page);
  await page.getByRole("row", { name: /^Template Study metadata/ }).click();
  await expect(page.locator(".information h2")).toHaveText("Study metadata");
}
async function typeFilter(page) {
  await dashboard(page);
  await page
    .locator("cedar-filter-chip")
    .first()
    .getByRole("button")
    .first()
    .click();
  await expect(
    page.getByRole("dialog", { name: "Filter by type" }),
  ).toBeVisible();
}
async function sortMenu(page) {
  await dashboard(page);
  await page.getByRole("button", { name: "Sort options", exact: true }).click();
  await expect(page.getByRole("menu", { name: "Sort options" })).toBeVisible();
  // Opening schedules focus after the panel renders. Finish that handoff before a test
  // moves focus elsewhere; otherwise the opening callback can take it back mid-audit.
  await expect(page.getByRole("menu", { name: "Sort options" })
    .locator('[aria-checked="true"]').first()).toBeFocused();
}

/** A home folder holding a folder that takes items and one that does not, as Move and Copy list them. */
async function folders(page) {
  const folder = (id, name, allowed = true) => ({
    "@id": id,
    resourceType: "folder",
    "schema:name": name,
    "pav:lastUpdatedOn": "2026-01-02T12:00:00Z",
    currentUserPermissions: {
      capabilities: allowed ? ["copyIntoFolder", "moveIntoFolder"] : [],
    },
  });
  const home = folder("home", "My workspace");
  const children = [folder("archive", "Archive"), folder("restricted", "Read only", false)];
  await page.route("**/folders/**", (route) => {
    const url = new URL(route.request().url());
    if (!url.searchParams.has("resource_types") && url.pathname.endsWith("/contents"))
      return route.fallback();
    const id = decodeURIComponent(url.pathname.split("/folders/")[1].split("/")[0]);
    if (url.pathname.endsWith("/contents"))
      return route.fulfill({
        json: {
          resources: id === "home" ? children : [],
          totalCount: id === "home" ? children.length : 0,
          pathInfo: [home],
        },
      });
    return route.fulfill({ json: [home, ...children].find((f) => f["@id"] === id) ?? home });
  });
}
/** The Move or Copy dialog, its folders listed. */
async function picker(page, label) {
  await folders(page);
  await dashboard(page);
  await page.getByRole("button", { name: "Actions for Study metadata", exact: true }).click();
  await page.locator(".resource-menu").getByRole("button", { name: label, exact: true }).click();
  await expect(page.locator("dialog .folder-scroll")).toHaveAttribute("aria-busy", "false");
  await expect(page.locator("dialog .folder-scroll tbody tr")).toHaveCount(2);
}

/**
 * One control of each kind, found in the state that shows it. Each is scanned once with the pointer
 * resting on it and once focused from the keyboard, since both change how it is drawn and both can
 * open its help.
 */
const controls = {
  button: [
    dashboard,
    (page) =>
      page.getByRole("button", { name: "Refresh workspace", exact: true }),
  ],
  link: [
    dashboard,
    (page) => page.getByRole("link", { name: "Shared with Me", exact: true }),
  ],
  "text box": [
    dashboard,
    (page) =>
      page.getByRole("textbox", { name: "Search workspace", exact: true }),
  ],
  select: [
    dashboard,
    (page) => page.getByRole("combobox", { name: "Version", exact: true }),
  ],
  tab: [
    selected,
    (page) => page.getByRole("tab", { name: "Version", exact: true }),
  ],
  checkbox: [
    typeFilter,
    (page) => page.getByRole("checkbox", { name: "Folder", exact: true }),
  ],
  "menu item": [
    sortMenu,
    (page) =>
      page.getByRole("menuitemradio", { name: "Last modified", exact: true }),
  ],
  "filter row": [
    (page, api) => states["more filters menu"](page, api),
    (page) => page.getByRole("button", { name: "Category", exact: true }),
  ],
  "filter category": [
    (page, api) => states["Category filter"](page, api),
    (page) => page.getByRole("treeitem", { name: "Archive", exact: true }),
  ],
  "list row": [
    dashboard,
    (page) => page.getByRole("row", { name: /^Template Study metadata/ }),
  ],
};

/** Each state the gate scans, and what it leaves out of the scan. */
const states = {
  dashboard: (page) => route(page, "/dashboard"),
  "dashboard list": (page) => dashboard(page),
  // Grid view hides the header row, so an empty grid view must not leave a grid without rows.
  "empty grid": async (page, api) => {
    api.emptyFolder = true;
    await route(page, "/dashboard?view=grid");
    await expect(page.locator(".table-scroll.explorer-grid .empty")).toBeVisible();
  },
  groups: (page) => route(page, "/groups"),
  "selected group": async (page) => {
    await route(page, "/groups");
    const find = page.getByRole("combobox", {
      name: "Find a group",
      exact: true,
    });
    await find.fill("Research");
    await find.press("Enter");
    await expect(page.getByLabel("Name", { exact: true })).toHaveValue(
      "Research team",
    );
  },
  categories: (page) => route(page, "/categories"),
  "selected category": async (page) => {
    await route(page, "/categories");
    const biology = page.getByRole("treeitem", { name: "Biology", exact: true });
    await biology.click();
    await biology.press("ArrowRight");
    await expect(page.getByRole("treeitem", { name: "Assays", exact: true })).toBeVisible();
    await expect(page.getByRole("table")).toBeVisible();
  },
  profile: (page) => route(page, "/profile"),
  settings: (page) => route(page, "/settings"),
  privacy: (page) => route(page, "/privacy"),
  permissions: async (page) => {
    await dashboard(page);
    await action(page, "Permissions");
  },
  "search results": async (page) => {
    await route(page, "/dashboard?search=study");
    await expect(page.locator("a.answer-search")).toBeVisible();
  },
  "active filter chips": (page) =>
    route(
      page,
      "/dashboard?view=list&resource_types=folder,template&modified=week",
    ),
  "type filter": typeFilter,
  "date filter": async (page) => {
    await dashboard(page);
    await page
      .locator("cedar-filter-chip")
      .nth(1)
      .getByRole("button")
      .first()
      .click();
    await expect(
      page.getByRole("dialog", { name: "Filter by last modified" }),
    ).toBeVisible();
  },
  // A filter's popover lies over the listing, the paging line, the chips that follow its own and, in a
  // narrow window, the Information panel. The dashboard's own states and "set filters" scan them, so
  // here the scan reads the rest of the page.
  ...Object.fromEntries(Object.entries(filterScreens).map(([name, open]) => [name, async (page, api) => {
    await open(page, api);
    if (name === "set filters") return [];
    const beneath = [".table-scroll", ".paging", ".information"];
    return name.endsWith(" filter") && name !== "no matching filter"
      ? [...beneath, '[data-chip="more"]', ".filters > button"]
      : beneath;
  }])),
  "resource menu": async (page) => {
    await dashboard(page);
    await page
      .getByRole("button", { name: "Actions for Study metadata", exact: true })
      .click();
    await expect(page.locator(".resource-menu button").first()).toBeFocused();
  },
  "user menu": async (page) => {
    await dashboard(page);
    await page.locator('summary[aria-label="User menu"]').click();
    await expect(
      page.getByRole("link", { name: "Profile", exact: true }),
    ).toBeVisible();
  },
  "actions menu": async (page) => {
    await dashboard(page);
    await page.locator('summary[aria-label="Actions menu"]').click();
    await expect(
      page.getByRole("link", { name: "Groups", exact: true }),
    ).toBeVisible();
  },
  "new menu": async (page) => {
    await dashboard(page);
    await page.getByRole("button", { name: "New", exact: true }).click();
    await expect(page.locator(".new-menu nav")).toBeVisible();
  },
  "sort menu": sortMenu,
  "information panel": selected,
  "version tab": async (page) => {
    await selected(page);
    await page.getByRole("tab", { name: "Version", exact: true }).click();
    await expect(
      page.getByRole("tab", { name: "Version", exact: true }),
    ).toHaveAttribute("aria-selected", "true");
  },
  "artifact with categories": async (page, api) => {
    api.categories = ["assays", "archive"];
    await selected(page);
    await expect(
      page.getByRole("list", { name: "Categories", exact: true }).getByRole("listitem"),
    ).toHaveText(["Archive", "Biology / Assays"]);
  },
  // CEE renders the form, and its own gate assesses it.
  "metadata editor": async (page) => {
    await page.goto("/instances/edit/instance");
    await expect(page.getByLabel("Instance name")).toHaveValue("Study record");
    return ["cedar-embeddable-editor"];
  },
  notification: async (page) => {
    await dashboard(page);
    await action(page, "Rename");
    await page.getByLabel("Name", { exact: true }).fill("Renamed");
    await page
      .getByRole("dialog")
      .getByRole("button", { name: "Rename", exact: true })
      .click();
    await expect(page.locator(".toast")).toContainText("Saved.");
  },
  error: async (page) => {
    await dashboard(page);
    await page.route("**/api/resource/folders/home/contents?**", (route) =>
      route.fulfill({ status: 503, json: { message: "Listing unavailable" } }),
    );
    await page
      .getByRole("button", { name: "Refresh workspace", exact: true })
      .click();
    await expect(page.getByRole("alert")).toContainText("Listing unavailable");
  },
  "move dialog": (page) => picker(page, "Move"),
  "copy dialog": (page) => picker(page, "Copy"),
  "publish dialog": async (page) => {
    await dashboard(page);
    await action(page, "Publish");
    await expect(
      page.locator("dialog[open]").getByRole("textbox", { name: "Patch", exact: true }),
    ).toBeVisible();
  },
  "renumber draft dialog": async (page) => {
    await dashboard(page);
    await action(page, "Renumber Draft");
    // A version below 0.0.1 shows the dialog with its error.
    const dialog = page.locator("dialog[open]");
    await dialog.getByRole("textbox", { name: "Major", exact: true }).fill("0");
    await expect(dialog.getByRole("alert")).toHaveText("Use version 0.0.1 or later.");
  },
};
/**
 * The states a narrow window rearranges, scanned again at the narrow width the visual suite takes.
 * The panels stack, the toolbars wrap and the dialogs fill the width.
 */
for (const name of [
  "dashboard",
  "dashboard list",
  "search results",
  "information panel",
  "type filter",
  "full more filters menu",
  "unavailable filters",
  "set filters",
  ...Object.keys(filterScreens).filter((name) => name.endsWith(" filter")),
  "resource menu",
  "user menu",
  "selected group",
  "selected category",
  "profile",
  "privacy",
  "permissions",
  "move dialog",
  "publish dialog",
]) {
  const open = states[name];
  states[`narrow ${name}`] = async (page, api) => {
    await page.setViewportSize({ width: 375, height: 812 });
    return open(page, api);
  };
}
for (const [kind, [open, find]] of Object.entries(controls)) {
  states[`hovered ${kind}`] = async (page, api) => {
    const exclude = await open(page, api);
    const control = find(page);
    await control.hover();
    await expect
      .poll(() => control.evaluate((element) => element.matches(":hover")))
      .toBe(true);
    if (await control.getAttribute("data-cedar-help"))
      await expect(page.getByRole("tooltip")).toBeVisible();
    return exclude;
  };
  states[`focused ${kind}`] = async (page, api) => {
    const exclude = await open(page, api);
    const control = find(page);
    // A key press first, so focus is drawn as it is for someone using the keyboard.
    await page.keyboard.press(kind === "menu item" ? "ArrowDown" : "Tab");
    await control.focus();
    await expect
      .poll(() =>
        control.evaluate((element) => element.matches(":focus-visible")),
      )
      .toBe(true);
    if (await control.getAttribute("data-cedar-help"))
      await expect(page.getByRole("tooltip")).toBeVisible();
    return exclude;
  };
}

/** An axe target without the attributes Angular names after a build's components. */
const normalized = (node) =>
  node.target.join(" ").replace(/\[_ng(content|host)-[^\]]*\]/g, "");
const element = (page, node) =>
  page.locator("css=" + node.target.join(" ")).first();

/**
 * The lowest contrast between a text's colour and what is painted under the parts of it that show,
 * as WCAG computes it, or null when none of it shows. Two screenshots of the element, with its text
 * and with its text transparent, give where the glyphs are and the background at each. A pixel
 * counts as a glyph's only when the text changes it markedly. Repainting can shift what is drawn over
 * the text by a level or two, and an edge the glyph barely covers says nothing its core does not.
 * Glyphs something opaque covers are drawn in neither screenshot, so they do not count.
 */
async function textContrast(page, node) {
  const text = element(page, node);
  // Text a scroll container holds out of view, as a narrow window's table and a dialog's body can,
  // is scrolled into view for the measurement and put back afterwards.
  const scrolled = await text.evaluate((element) => {
    const box = element.getBoundingClientRect();
    const within = (area) =>
      box.left >= area.left && box.top >= area.top && box.right <= area.right && box.bottom <= area.bottom;
    let shown = within({ left: 0, top: 0, right: innerWidth, bottom: innerHeight });
    for (let node = element.parentElement; node && shown; node = node.parentElement)
      if (getComputedStyle(node).overflow !== "visible") shown = within(node.getBoundingClientRect());
    if (shown) return false;
    const positions = [];
    for (let node = element.parentElement; node; node = node.parentElement)
      positions.push([node, node.scrollLeft, node.scrollTop]);
    window.__contrastScroll = { positions, x: scrollX, y: scrollY };
    element.scrollIntoView({ block: "nearest", inline: "nearest" });
    return true;
  });
  const box = await text.boundingBox();
  const clip = {
    x: Math.floor(box.x),
    y: Math.floor(box.y),
    width: Math.ceil(box.x + box.width) - Math.floor(box.x),
    height: Math.ceil(box.y + box.height) - Math.floor(box.y),
  };
  const shot = () =>
    page.screenshot({
      clip,
      animations: "disabled",
      caret: "hide",
      scale: "css",
    });
  const color = await text.evaluate(
    (element) => getComputedStyle(element).color,
  );
  const shown = await shot();
  await text.evaluate((element) => {
    element.dataset.contrastProbe = element.style.cssText;
    element.style.setProperty("color", "transparent", "important");
    element.style.setProperty(
      "-webkit-text-fill-color",
      "transparent",
      "important",
    );
  });
  const hidden = await shot();
  await text.evaluate((element) => {
    element.style.cssText = element.dataset.contrastProbe;
    delete element.dataset.contrastProbe;
  });
  if (scrolled)
    await page.evaluate(() => {
      const { positions, x, y } = window.__contrastScroll;
      for (const [node, left, top] of positions) [node.scrollLeft, node.scrollTop] = [left, top];
      scrollTo(x, y);
      delete window.__contrastScroll;
    });
  return page.evaluate(
    async ({ shown, hidden, color }) => {
      const pixels = async (png) => {
        const image = new Image();
        image.src = "data:image/png;base64," + png;
        await image.decode();
        const canvas = new OffscreenCanvas(image.width, image.height);
        const context = canvas.getContext("2d");
        context.drawImage(image, 0, 0);
        return context.getImageData(0, 0, image.width, image.height).data;
      };
      const canvas = new OffscreenCanvas(1, 1).getContext("2d");
      canvas.fillStyle = color;
      canvas.fillRect(0, 0, 1, 1);
      const [r, g, b, a] = canvas.getImageData(0, 0, 1, 1).data;
      const luminance = (channels) =>
        channels
          .map((value) => value / 255)
          .map((value) =>
            value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4,
          )
          .reduce(
            (sum, value, index) =>
              sum + value * [0.2126, 0.7152, 0.0722][index],
            0,
          );
      const [withText, without] = await Promise.all([
        pixels(shown),
        pixels(hidden),
      ]);
      let lowest = Infinity;
      for (let i = 0; i < withText.length; i += 4) {
        if (
          [0, 1, 2].every(
            (channel) =>
              Math.abs(withText[i + channel] - without[i + channel]) < 32,
          )
        )
          continue;
        const background = [without[i], without[i + 1], without[i + 2]];
        const foreground = [r, g, b].map(
          (value, channel) =>
            (value * a + background[channel] * (255 - a)) / 255,
        );
        const [light, dark] = [
          luminance(foreground),
          luminance(background),
        ].sort((x, y) => y - x);
        lowest = Math.min(lowest, (light + 0.05) / (dark + 0.05));
      }
      return lowest === Infinity ? null : Math.floor(lowest * 100) / 100;
    },
    {
      shown: shown.toString("base64"),
      hidden: hidden.toString("base64"),
      color,
    },
  );
}

/** How each rule's undecided result is measured, as the settled list records it. */
const measures = {
  "color-contrast": async (page, node) => {
    const ratio = await textContrast(page, node);
    if (ratio === null) return "covered";
    const required = parseFloat(node.any[0].data.expectedContrastRatio);
    expect(
      ratio,
      `${normalized(node)} measures below ${required}:1`,
    ).toBeGreaterThanOrEqual(required);
    return `${ratio.toFixed(2)}:1`;
  },
  // A target is measured by its size. One under 24 px would need its spacing measured instead.
  "target-size": async (page, node) => {
    const box = await element(page, node).boundingBox();
    expect(
      Math.min(box.width, box.height),
      `${normalized(node)} is under 24 px`,
    ).toBeGreaterThanOrEqual(24);
    return `${Math.round(box.width)} × ${Math.round(box.height)} px`;
  },
  "aria-valid-attr-value": (page, node) =>
    element(page, node).evaluate((control) =>
      control
        .getAttribute("aria-controls")
        .split(/\s+/)
        .map((id) => {
          const target = document.getElementById(id);
          return target
            ? `${target.getAttribute("role") ?? target.localName} #${id}`
            : `missing #${id}`;
        })
        .join(", "),
    ),
};

/** Text a popup lies over entirely, so that none of it shows and no contrast can be seen. */
const covered = (target, text, states, popup) => ({
  rule: "color-contrast",
  target,
  text,
  states,
  measured: "covered",
  reason: `${popup} lies over all of it, and the popup is opaque.`,
});
const typeFilterStates = [
  "type filter",
  "hovered checkbox",
  "focused checkbox",
  "narrow type filter",
];
const filters = [...typeFilterStates, "date filter"];
const newMenu = "The open New menu";
const datePopover = "The open date filter";
/** Text of the Permissions dialog's access list that a narrow window's dialog body scrolls out of view. */
const narrowAccess = (target, text, measured) => ({
  rule: "color-contrast",
  target,
  text,
  states: ["narrow permissions"],
  measured,
  reason:
    "In a narrow window the Permissions dialog's body scrolls, and axe cannot tell whether the dialog's surface lies under text scrolled out of view. Scrolled into view, nothing lies over it, and it meets 4.5:1 against the dialog.",
});

/**
 * Results axe could not decide, each settled by a measurement this spec repeats. axe gives up on
 * text an open menu or popover lies over, on text it cannot see whole behind its background, and on
 * a control whose background draws its icon, and it asks for review of a popup button that names
 * its popup. A state that leaves a result undecided which is not listed here fails, and so does an
 * entry none of its states produces, so the list says exactly what the gate has settled.
 *
 * Text a popup's shadow falls across measures a little differently with each renderer's glyph
 * edges, so its entry gives the least it must measure, "at least 4.5:1", rather than one value.
 */
const settled = [
  // The explanation at the foot of a filter's popover. Which of them axe can decide differs with the
  // width each platform gives the same line, so an entry here need not be produced.
  {
    rule: "color-contrast",
    target: ".hint",
    text: "",
    states: Object.keys(states).filter((name) => name.endsWith(" filter")),
    optional: true,
    measured: "7.45:1",
    reason:
      "The popover's body can scroll, and axe cannot always tell whether the popover's surface lies under all of its last line. Nothing lies over it, and it meets 4.5:1 against the popover.",
  },
  ...[2, 3, 4].map((place) => ({
    rule: "color-contrast",
    target: `.choice:nth-child(${place}) > .select > .any`,
    text: "Any",
    states: ["Yes/No answer filter", "narrow Yes/No answer filter"],
    measured: "7.45:1",
    reason:
      "The chevron is drawn over the select's right padding. Measured where its glyphs are, its text meets 4.5:1 against the select.",
  })),
  // Text an open menu or popover lies over. Each popup is opaque, so only what shows is measured.
  {
    rule: "color-contrast",
    target: "p",
    text: "Select an item to see its details",
    states: ["user menu", "actions menu"],
    measured: "at least 4.5:1",
    reason:
      "An open header menu lies over part of the Information panel's empty-state line. What shows meets 4.5:1 against the panel.",
  },
  covered(
    "p",
    "Select an item to see its details",
    ["narrow type filter"],
    "The open type filter at a narrow width",
  ),
  covered(".active", "Home", ["new menu"], newMenu),
  covered(
    '.destinations > a[routerlink="/dashboard"]:nth-child(2)',
    "Shared with Me",
    ["new menu"],
    newMenu,
  ),
  covered(
    'a[routerlink="/dashboard"]:nth-child(3)',
    "Shared with Everyone",
    ["new menu"],
    newMenu,
  ),
  covered(
    'a[routerlink="/dashboard"]:nth-child(4)',
    "Community Folders",
    ["new menu"],
    newMenu,
  ),
  covered(
    'th[aria-sort="ascending"] > button',
    "Name",
    filters,
    "An open filter popover",
  ),
  covered(
    "#resource-name-0",
    "Study metadata",
    filters,
    "An open filter popover",
  ),
  covered(
    'th[aria-sort="none"] > button',
    "Last modified",
    ["date filter"],
    datePopover,
  ),
  covered("time", "1 day ago", ["date filter"], datePopover),
  covered(
    ".paging > span:nth-child(2)",
    "Displaying 1–1 of 1",
    ["date filter", "narrow type filter"],
    "The open filter popover",
  ),
  covered('th[aria-sort="none"] > button', "Last modified", ["narrow type filter"], "The open type filter"),
  covered("time", "1 day ago", ["narrow type filter"], "The open type filter"),
  // Text axe cannot see whole behind its background.
  {
    rule: "color-contrast",
    target: "span",
    text: "Make Sam Curator the owner",
    states: ["owner confirmation"],
    // WebKit settles this keyboard-opened, scoped modal automatically; the other engines request review.
    applies: (page) => page.context().browser().browserType().name() !== "webkit",
    measured: "16.10:1",
    reason:
      "The ownership confirmation can scroll, and axe cannot tell whether its surface lies under all of its question. Nothing lies over it, and it meets 4.5:1 against the confirmation.",
  },
  narrowAccess('span[data-cedar-help="Sam Curator"]', "Sam Curator", "16.10:1"),
  narrowAccess(
    '.access-row[role="row"]:nth-child(3) > .type-cell[role="cell"]',
    "User",
    "7.45:1",
  ),
  // A control whose background draws its icon.
  {
    rule: "color-contrast",
    target: 'select[aria-label="Role for Sam Curator"]',
    text: "Viewer",
    states: ["permissions", "narrow permissions"],
    measured: "16.10:1",
    reason:
      "The role select draws its chevron with gradients in its right padding. Measured where its glyphs are, its text meets 4.5:1 against the select.",
  },
  {
    rule: "color-contrast",
    target: 'select[aria-label="Role for Sam Curator"]',
    text: "ClassifierEditorManager",
    states: ["selected category", "narrow selected category"],
    measured: "16.10:1",
    reason: "As the role select in the permissions dialog.",
  },
  {
    rule: "color-contrast",
    target: 'select[aria-label="Role for Research team"]',
    text: "ClassifierEditorManager",
    states: ["selected category", "narrow selected category"],
    measured: "16.10:1",
    reason: "As the role select in the permissions dialog.",
  },
];

/** Fail on any undecided result `state` leaves that the settled list does not name, and measure the rest. */
async function settle(page, state, undecided) {
  const found = [];
  for (const { rule, node } of undecided)
    found.push({
      rule,
      node,
      target: normalized(node),
      text: ((await element(page, node).textContent()) ?? "").trim(),
    });
  const named = (entry, result) =>
    entry.rule === result.rule &&
    entry.target === result.target &&
    result.text.startsWith(entry.text);
  const expected = settled.filter((entry) => entry.states.includes(state) && (!entry.applies || entry.applies(page)));
  const unlisted = [];
  for (const result of found) {
    const entry = expected.find((entry) => named(entry, result));
    const measured = measures[result.rule]
      ? await measures[result.rule](page, result.node)
      : "no measure";
    if (entry?.measured.startsWith("at least "))
      expect(parseFloat(measured), `${entry.target} “${entry.text}”`).toBeGreaterThanOrEqual(
        parseFloat(entry.measured.slice("at least ".length)),
      );
    else if (entry)
      expect(measured, `${entry.target} “${entry.text}”`).toBe(entry.measured);
    else
      unlisted.push(
        `${result.rule} ${result.target} “${result.text.slice(0, 40)}” measures ${measured}`,
      );
  }
  expect(unlisted, "undecided results the settled list does not name").toEqual(
    [],
  );
  const unproduced = expected.filter(
    (entry) => !entry.optional && !found.some((result) => named(entry, result)),
  );
  expect(
    unproduced.map((entry) => `${entry.rule} ${entry.target} “${entry.text}”`),
    `settled entries ${state} no longer produces`,
  ).toEqual([]);
}

for (const [name, state] of Object.entries(states))
  test(`accessible ${name}`, async ({ page, api }) => {
    const exclude = (await state(page, api)) ?? [];
    const { violations, undecided } = await audit(page, exclude);
    expect(violations).toEqual([]);
    await settle(page, name, undecided);
  });

test("nested confirmation and permission toast remain accessible and operable", async ({
  page,
  api,
}) => {
  await dashboard(page);
  await action(page, "Permissions");
  const owner = page.getByRole("checkbox", {
    name: "Make Sam Curator the owner",
  });
  await owner.focus();
  await owner.press("Space");
  await expect(page.locator(".confirmation-dialog:modal")).toBeVisible();
  // The underlying Permissions dialog is inert under the native modal; its own state is audited above.
  const { violations, undecided } = await audit(page, [], ".confirmation-dialog");
  expect(violations).toEqual([]);
  await settle(page, "owner confirmation", undecided);
  await page.keyboard.press("Escape");
  await expect(page.locator(".confirmation-dialog")).toHaveCount(0);
  await expect(owner).toBeFocused();
  await page
    .getByRole("combobox", { name: "Role for Sam Curator" })
    .selectOption("editor");
  await expect(page.locator("dialog[open] .toast")).toContainText(
    "Permissions saved.",
  );
  await page.getByRole("button", { name: "Dismiss notification" }).click();
  await expect(page.locator(".toast")).toHaveCount(0);
  await expect(
    page.getByRole("button", { name: "Done", exact: true }),
  ).toBeEnabled();
});

test("a row being dragged leaves the accessibility tree until the drag ends", async ({ page, api }) => {
  await dashboard(page);
  const row = page.locator("tr.explorer-item:not(.cdk-drag-disabled)").first();
  const id = await row.getAttribute("data-resource-id");
  const icon = row.locator(".resource-icon");
  await icon.hover();
  const start = await icon.boundingBox();
  await page.mouse.down();
  await page.mouse.move(start.x + start.width / 2 + 10, start.y + start.height / 2 + 40, { steps: 6 });
  await expect(page.locator("body")).toHaveClass(/explorer-dragging/);
  // CDK keeps the dragged row in the document, outside its table, while the drag lasts.
  const moved = page.locator(`body > [data-resource-id="${id}"]`);
  await expect(moved).toHaveJSProperty("inert", true);
  const { violations } = await audit(page);
  expect(violations.filter((violation) => violation.id === "aria-required-parent")).toEqual([]);
  await page.mouse.move(start.x + start.width / 2, start.y + start.height / 2, { steps: 6 });
  await page.mouse.up();
  await expect(page.locator("body")).not.toHaveClass(/explorer-dragging/);
  await expect(page.locator(`tbody [data-resource-id="${id}"]`)).toHaveJSProperty("inert", false);
});

// The page has one main heading in every view of the listing, and the Information panel names the
// selected item with a section heading beneath it.
test("every view of the listing has exactly one main heading", async ({ page, api }) => {
  await dashboard(page);
  const row = page.locator(".explorer-item").filter({ hasText: "Study metadata" });
  for (const view of ["List view", "Grid view"]) {
    await page.getByRole("button", { name: view, exact: true }).click();
    await row.locator(".explorer-modified").click();
    await expect(page.locator(".information").getByRole("heading", { level: 2, name: "Study metadata" })).toBeVisible();
    await expect(page.locator("h1")).toHaveCount(1);
    await expect(page.getByRole("heading", { level: 1, includeHidden: true })).toHaveText("Workspace");
    await row.focus();
    await page.keyboard.press("Escape");
    await expect(row).toHaveAttribute("aria-selected", "false");
    await expect(page.locator("h1")).toHaveCount(1);
  }
});

// The grid view draws the listing's body, rows and cells as cards, without their table display,
// which Chromium would otherwise drop from the grid's structure. Only Chromium lets a test read the
// accessibility tree a browser builds.
test("the grid view's cards keep the grid's row group, row and cell roles", async ({ page, api, browserName }) => {
  test.skip(browserName !== "chromium", "Only Chromium exposes its accessibility tree to a test.");
  await page.goto("/dashboard");
  await expect(page.locator(".explorer-grid .explorer-item").first()).toBeVisible();
  const cdp = await page.context().newCDPSession(page);
  const roles = async (selector) => {
    const { root } = await cdp.send("DOM.getDocument", { depth: -1 });
    const { nodeIds } = await cdp.send("DOM.querySelectorAll", { nodeId: root.nodeId, selector });
    const found = [];
    for (const nodeId of nodeIds) {
      const { nodes } = await cdp.send("Accessibility.getPartialAXTree", { nodeId, fetchRelatives: false });
      found.push(nodes[0].role.value);
    }
    return [...new Set(found)];
  };
  expect(await roles(".explorer-grid tbody")).toEqual(["rowgroup"]);
  expect(await roles(".explorer-grid tbody > tr")).toEqual(["row"]);
  expect(await roles(".explorer-grid tbody > tr > td")).toEqual(["gridcell"]);
});

// Controls scrolled partway past the top of the Metadata Editor's scroll pane must clip cleanly
// at the pane edge rather than overlapping the validation summary above them.
for (const [width, height] of [[1440, 1000], [375, 667]]) {
  test(`scrolled metadata form controls stay clear of the validation summary at ${width}px`, async ({
    page,
    api,
  }) => {
    await page.setViewportSize({ width, height });
    await page.goto("/instances/edit/instance");
    await expect(page.getByLabel("Instance name")).toHaveValue("Study record");
    await page.evaluate(() => {
      const cee = document.querySelector("cedar-embeddable-editor");
      cee.style.display = "block";
      const root = cee.shadowRoot ?? cee.attachShadow({ mode: "open" });
      root.innerHTML = `
        <div style="height: 300px"></div>
        <div class="mat-mdc-text-field-wrapper" style="display:flex;align-items:center;gap:4px;height:36px;padding:7.5px 0;box-sizing:border-box">
          <span id="number-label" style="display:none">Number</span>
          <input type="number" aria-labelledby="number-label" value="42.5" style="height:21px;line-height:21px;width:220px;border:0;padding:0" />
          <a href="https://ror.org/00f54p054" aria-label="Open the ROR page" style="display:inline-flex;align-items:center;justify-content:center;width:36px;height:36px">↗</a>
          <button type="button" aria-label="Clear" style="width:36px;height:36px;padding:0;border:0">×</button>
        </div>
        <div style="height: 1200px"></div>
      `;
      cee.dataQualityReport = {
        isValid: false,
        problems: [{ path: ["Title"], code: "required", message: "A value is required." }],
      };
      cee.dispatchEvent(new CustomEvent("change"));
    });
    await expect(page.getByLabel("Metadata warnings")).toBeVisible();
    // Place the row 17px past the top of the scroll pane — the exact partial-clip band that
    // previously overlapped the sticky warning summary.
    await page.evaluate(() => {
      const pane = document.querySelector(".metadata-scroll");
      const row = document.querySelector("cedar-embeddable-editor").shadowRoot.querySelector(".mat-mdc-text-field-wrapper");
      pane.scrollTop += row.getBoundingClientRect().top - (pane.getBoundingClientRect().top - 17);
    });
    const { violations } = await audit(page);
    expect(violations.filter((v) => v.id === "target-size")).toEqual([]);
  });
}
