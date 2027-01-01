import { test, expect, resource } from "./fixtures.mjs";
import AxeBuilder from "@axe-core/playwright";
import { comparePixels } from "./browser-tags.mjs";
import { focusedControl } from "./focus.mjs";

const owner = { "@id": "owner", firstName: "Alex", lastName: "Researcher" };
const home = { ...resource, "@id": "home", resourceType: "folder", "schema:name": "My workspace" };
const item = (id, type, name, isShared) => ({
  ...resource,
  "@id": id,
  resourceType: type,
  "schema:name": name,
  isShared,
});
const items = [
  item("bird", "template", "Bird Count", false),
  item("notes", "folder", "Field Notes", true),
  item("soil", "template", "Soil Sample Form", false),
  item("tide", "template", "Tide Log", true),
];
const everyone = { "@id": "everybody", "schema:name": "Everybody" };
const team = { "@id": "team", "schema:name": "Imaging Core" };
const person = (id, firstName, lastName, email) => ({
  user: { "@id": id, firstName, lastName, ...(email ? { email } : {}) },
  role: "editor",
});
const roles = {
  owner,
  userPermissions: [person("sam", "Sam", "Curator")],
  groupPermissions: [
    { group: team, role: "manager" },
    { group: everyone, role: "viewer" },
  ],
};

const mark = (page, name) => page.getByRole("button", { name: `Who “${name}” is shared with`, exact: true });
const popup = (page) => page.locator("cedar-shared-with");
const permissions = (page) => page.getByRole("dialog", { name: "Permissions", exact: true });
const rowOf = (page, id) => page.locator(`[data-resource-id="${id}"]`);
const lines = (page) =>
  popup(page)
    .locator("li")
    .evaluateAll((rows) =>
      rows.map((row) =>
        [...row.querySelectorAll(".shared-name, .shared-role")]
          .map((cell) => cell.textContent.replace(/\s+/g, " ").trim())
          .join(": "),
      ),
    );

/** Serve a home folder of `state.items`, and `state.roles` for each of them. */
async function serve(page, state) {
  await page.route("**/api/resource/folders/home/contents?**", (route) =>
    route.fulfill({ json: { resources: state.items, totalCount: state.items.length, pathInfo: [home] } }),
  );
  await page.route("**/api/group/groups?**", (route) =>
    route.fulfill({ json: { groups: [{ ...everyone, specialGroup: true }, team] } }),
  );
  const address = /\/api\/resource\/[^/]+\/(bird|notes|soil|tide|more-\d+)(\/[a-z]+)?$/;
  await page.route(address, async (route) => {
    const [, id, part] = route.request().url().match(address);
    if (part === "/permissions") {
      state.reads = (state.reads ?? 0) + 1;
      if (state.hold) await state.hold;
      if (state.refuse) return route.fulfill({ status: 500, json: { message: "Out of order" } });
      if (route.request().method() === "PUT") state.roles = { ...state.roles, userPermissions: [], groupPermissions: [] };
      return route.fulfill({ json: state.roles, headers: { ETag: '"acl"' } });
    }
    const { isShared: _said, ...report } = state.items.find((each) => each["@id"] === id);
    return route.fulfill({ json: report, headers: { ETag: '"1"' } });
  });
}
async function open(page, view = "grid", given = {}) {
  const state = { items, roles, ...given };
  await serve(page, state);
  await page.goto(`/dashboard?folderId=home&view=${view}`);
  await expect(rowOf(page, state.items[0]["@id"])).toBeVisible();
  await expect(page.locator(".table-scroll")).toHaveAttribute("aria-busy", "false");
  return state;
}

for (const view of ["grid", "list"]) {
  test(`the ${view} view marks what is shared, and the mark says who with`, async ({ page, api }) => {
    await open(page, view);
    await expect(page.locator(".explorer-shared")).toHaveCount(2);
    for (const id of ["bird", "soil"]) await expect(rowOf(page, id).locator(".explorer-shared")).toHaveCount(0);
    await mark(page, "Tide Log").hover();
    await expect(page.getByRole("tooltip")).toHaveText("Shared");

    await mark(page, "Tide Log").click();
    await expect(page.getByRole("dialog", { name: "Who “Tide Log” is shared with", exact: true })).toBeVisible();
    await expect(popup(page).getByRole("heading")).toHaveText("Shared with");
    await expect.poll(() => lines(page)).toEqual(["Everyone: Viewer", "Imaging Core: Manager", "Sam Curator: Editor"]);
    await expect(mark(page, "Tide Log")).toHaveAttribute("aria-expanded", "true");
    await expect(mark(page, "Field Notes")).toHaveAttribute("aria-expanded", "false");
    await expect(page.getByRole("tooltip")).toHaveCount(0);

    // The mark is not the row: it selects nothing and opens nothing.
    await expect(rowOf(page, "tide")).toHaveAttribute("aria-selected", "false");
    expect(new URL(page.url()).pathname).toBe("/dashboard");
    await mark(page, "Tide Log").click();
    await expect(popup(page)).toHaveCount(0);
    await mark(page, "Tide Log").dblclick();
    expect(new URL(page.url()).pathname).toBe("/dashboard");
    await expect(rowOf(page, "tide")).toHaveAttribute("aria-selected", "false");
  });

  test(`the ${view} view keeps its rows and names in place beside a mark`, async ({ page, api }) => {
    const long = "Quarterly seawater temperature and salinity readings taken along the northern harbor wall";
    const plain = [
      item("bird", "template", "Bird Count", false),
      item("notes", "folder", long, false),
      item("tide", "template", long, false),
    ];
    const state = await open(page, view, { items: plain });
    const boxes = () => page.locator(".explorer-item").evaluateAll((rows) => rows.map((row) => row.getBoundingClientRect().toJSON()));
    for (const width of [1280, 900, 390, 320]) {
      await page.setViewportSize({ width, height: 800 });
      state.items = plain;
      await page.reload();
      await expect(rowOf(page, "tide")).toBeVisible();
      const before = await boxes();
      state.items = plain.map((each) => ({ ...each, isShared: true }));
      await page.reload();
      await expect(page.locator(".explorer-shared")).toHaveCount(3);
      const after = await boxes();
      // On a phone's list a name wraps, and its mark takes a line of its own, up to 17 px, only when the name's last is full.
      if (view === "grid" || width > 760) expect(after, `${width}`).toEqual(before);
      else
        for (const [row, { height }] of after.entries()) {
          const taller = height - before[row].height;
          expect(taller, `row ${row} at ${width}`).toBeGreaterThanOrEqual(-0.5);
          expect(taller, `row ${row} at ${width}`).toBeLessThanOrEqual(17.5);
        }
      for (const id of ["bird", "notes", "tide"]) {
        const [cell, name, button] = await rowOf(page, id).evaluate((row) =>
          [row.closest(".explorer-grid") ? row : row.querySelector("td"), row.querySelector("[id^=resource-name-]"), row.querySelector(".explorer-shared")].map((part) =>
            part.getBoundingClientRect().toJSON(),
          ),
        );
        // The button reaches 4 px past its icon, which stays in the name's column.
        expect(button.right - 4, `${id} at ${width}`).toBeLessThanOrEqual(cell.right + 0.5);
        expect(button.width).toBeGreaterThanOrEqual(24);
        expect(button.height).toBeGreaterThanOrEqual(24);
        if (view === "grid" || width > 760) expect(button.left, `${id} at ${width}`).toBeGreaterThanOrEqual(name.right - 0.5);
      }
    }
  });
}

test("six names are listed, and the rest are counted", async ({ page, api }) => {
  const people = ["Ada Ames", "Ben Bates", "Cal Cole", "Dee Dunn", "Eve Ellis", "Flo Ford"].map((name) =>
    person(name, ...name.split(" ")),
  );
  const state = await open(page, "grid", { roles: { ...roles, userPermissions: [...people].reverse() } });
  await mark(page, "Tide Log").click();
  await expect
    .poll(() => lines(page))
    .toEqual([
      "Everyone: Viewer",
      "Imaging Core: Manager",
      "Ada Ames: Editor",
      "Ben Bates: Editor",
      "Cal Cole: Editor",
      "Dee Dunn: Editor",
    ]);
  await expect(popup(page).getByText("and 2 more", { exact: true })).toBeVisible();
  await page.keyboard.press("Escape");

  state.roles = { ...roles, userPermissions: people.slice(0, 4) };
  await mark(page, "Tide Log").click();
  await expect(popup(page).locator("li")).toHaveCount(6);
  await expect(popup(page).getByText(/more$/)).toHaveCount(0);
});

test("two people with one name are told apart by their email addresses", async ({ page, api }) => {
  await open(page, "grid", {
    roles: {
      owner,
      groupPermissions: [],
      userPermissions: [
        person("a", "Wei", "Chen", "wchen@example.org"),
        person("b", "Wei", "Chen", "wei.chen@example.org"),
        person("c", "Ada", "Ames", "ada@example.org"),
      ],
    },
  });
  await mark(page, "Tide Log").click();
  await expect
    .poll(() => lines(page))
    .toEqual(["Ada Ames: Editor", "Wei Chen wchen@example.org: Editor", "Wei Chen wei.chen@example.org: Editor"]);
});

test("the pop-up closes on a click elsewhere, moves to another mark, and closes when the page scrolls", async ({ page, api }) => {
  const many = [...items, ...Array.from({ length: 40 }, (_, n) => item(`more-${n}`, "template", `Survey ${n}`, false))];
  await open(page, "list", { items: many });
  await mark(page, "Tide Log").click();
  await expect(popup(page).locator("li")).toHaveCount(3);
  await popup(page).getByRole("heading").click();
  await expect(popup(page)).toBeVisible();

  await mark(page, "Field Notes").click();
  await expect(popup(page)).toHaveCount(1);
  await expect(popup(page)).toHaveAccessibleName("Who “Field Notes” is shared with");
  await expect(mark(page, "Tide Log")).toHaveAttribute("aria-expanded", "false");

  await rowOf(page, "bird").locator(".explorer-modified").click();
  await expect(popup(page)).toHaveCount(0);
  await expect(rowOf(page, "bird")).toHaveAttribute("aria-selected", "true");

  await mark(page, "Tide Log").click();
  await expect(popup(page)).toBeVisible();
  await rowOf(page, "soil").getByRole("button", { name: "Actions for Soil Sample Form" }).click();
  await expect(popup(page)).toHaveCount(0);
  await expect(page.locator(".resource-menu")).toBeVisible();
  await mark(page, "Tide Log").click();
  await expect(page.locator(".resource-menu")).toHaveCount(0);
  await expect(popup(page)).toBeVisible();

  await page.locator(".table-scroll").evaluate((list) => {
    const scrolls = [list, ...list.querySelectorAll("*")].find((each) => each.scrollHeight > each.clientHeight + 50 && /auto|scroll/.test(getComputedStyle(each).overflowY));
    (scrolls ?? document.scrollingElement).scrollBy(0, 60);
  });
  await expect(popup(page)).toHaveCount(0);
});

test("the pop-up works from the keyboard, and one Escape gives focus back to the mark", async ({ page, api }) => {
  await open(page, "list");
  await rowOf(page, "tide").focus();
  await mark(page, "Tide Log").focus();
  const who = 'button "Who “Tide Log” is shared with"';
  for (const key of ["Enter", "Space"]) {
    await page.keyboard.press(key);
    await expect(popup(page)).toBeFocused();
    await expect(popup(page).locator("li")).toHaveCount(3);
    await page.keyboard.press("Escape");
    await expect(popup(page)).toHaveCount(0);
    await expect.poll(() => focusedControl(page)).toBe(who);
  }
  // Tab reaches Permissions and then what follows the mark. Shift and Tab goes back to the mark.
  await page.keyboard.press("Enter");
  await expect(popup(page)).toBeFocused();
  await page.keyboard.press("Tab");
  await expect.poll(() => focusedControl(page)).toBe('button "Permissions"');
  await page.keyboard.press("Shift+Tab");
  await expect.poll(() => focusedControl(page)).toBe(who);
  await expect(popup(page)).toBeVisible();
  await expect(page.getByRole("tooltip")).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(popup(page)).toHaveCount(0);
  await page.keyboard.press("Tab");
  const next = await focusedControl(page);
  await page.keyboard.press("Shift+Tab");
  await expect.poll(() => focusedControl(page)).toBe(who);
  await page.keyboard.press("Enter");
  await expect(popup(page)).toBeFocused();
  await page.keyboard.press("Tab");
  await page.keyboard.press("Tab");
  await expect.poll(() => focusedControl(page)).toBe(next);
  await expect(popup(page)).toHaveCount(0);
});

test("an Escape that arrives as the pop-up is drawn closes it, and focus is on the mark", async ({ page, api }) => {
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await open(page, "grid");
  // The pop-up enters the page a task before it is given its item, and a key can arrive between the two.
  await page.evaluate(() => {
    window.escapes = 0;
    new MutationObserver(() => {
      if (window.escapes || !document.querySelector("cedar-shared-with")) return;
      window.escapes++;
      document.activeElement.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
    }).observe(document.body, { childList: true, subtree: true });
  });
  await mark(page, "Tide Log").focus();
  await page.keyboard.press("Enter");
  await expect.poll(() => page.evaluate(() => window.escapes)).toBe(1);
  await expect(popup(page)).toHaveCount(0);
  await expect.poll(() => focusedControl(page)).toBe('button "Who “Tide Log” is shared with"');
  expect(errors).toEqual([]);

  // The next one opens, reads and closes as any other.
  await page.keyboard.press("Enter");
  await expect(popup(page)).toBeFocused();
  await expect(popup(page).locator("li")).toHaveCount(3);
  await page.keyboard.press("Escape");
  await expect(popup(page)).toHaveCount(0);
});

test("Escape closes the pop-up before it cancels a cut or clears a selection", async ({ page, api }) => {
  await open(page, "grid");
  await rowOf(page, "tide").locator(".explorer-modified").click();
  await page.keyboard.press("ControlOrMeta+x");
  await expect(rowOf(page, "tide")).toHaveClass(/explorer-cut/);
  await mark(page, "Tide Log").click();
  await expect(popup(page)).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(popup(page)).toHaveCount(0);
  await expect(rowOf(page, "tide")).toHaveClass(/explorer-cut/);
  await expect(rowOf(page, "tide")).toHaveAttribute("aria-selected", "true");
});

for (const view of ["grid", "list"])
  test(`Permissions opens from the pop-up in the ${view} view, and the mark goes when the last role does`, async ({ page, api }) => {
    const state = await open(page, view);
    await mark(page, "Tide Log").click();
    await popup(page).getByRole("button", { name: "Permissions", exact: true }).click();
    await expect(popup(page)).toHaveCount(0);
    await expect(permissions(page).locator(".resource-context")).toContainText("Tide Log");
    await permissions(page).getByRole("button", { name: "Done", exact: true }).click();
    await expect(permissions(page)).toHaveCount(0);
    await expect.poll(() => focusedControl(page)).toBe('button "Who “Tide Log” is shared with"');

    await page.keyboard.press("Enter");
    await popup(page).getByRole("button", { name: "Permissions", exact: true }).click();
    await expect(permissions(page).locator(".resource-context")).toContainText("Tide Log");
    state.items = items.map((each) => (each["@id"] === "tide" ? { ...each, isShared: false } : each));
    await permissions(page).getByRole("button", { name: "Done", exact: true }).click();
    await expect(rowOf(page, "tide").locator(".explorer-shared")).toHaveCount(0);
    await expect(rowOf(page, "tide")).toBeFocused();
  });

test("a report read for an item leaves its mark", async ({ page, api }) => {
  await open(page, "grid");
  await rowOf(page, "tide").locator(".explorer-modified").click();
  await expect(page.getByRole("complementary", { name: "Resource information" })).toContainText("Tide Log");
  await rowOf(page, "tide").getByRole("button", { name: "Actions for Tide Log" }).click();
  await expect(page.locator(".resource-menu")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(mark(page, "Tide Log")).toBeVisible();
});

test("the pop-up says when it is reading, when it cannot and when nobody is left", async ({ page, api }) => {
  let release;
  const state = await open(page, "grid", { hold: new Promise((resolve) => (release = resolve)) });
  await mark(page, "Tide Log").click();
  await expect(popup(page)).toContainText("Loading…");
  release();
  await expect(popup(page).locator("li")).toHaveCount(3);
  await expect(popup(page)).not.toContainText("Loading…");
  await page.keyboard.press("Escape");

  state.refuse = true;
  await mark(page, "Tide Log").click();
  await expect(popup(page)).toContainText("Who this is shared with could not be read.");
  await expect(popup(page).getByRole("button", { name: "Permissions", exact: true })).toBeVisible();
  await expect(page.getByRole("alert")).toHaveCount(0);
  await page.keyboard.press("Escape");

  state.refuse = false;
  state.roles = { owner, userPermissions: [], groupPermissions: [] };
  await mark(page, "Tide Log").click();
  await expect(popup(page)).toContainText("This is no longer shared with anyone.");
});

for (const [width, height, view] of [
  [1280, 720, "grid"],
  [1280, 420, "list"],
  [390, 780, "grid"],
  [390, 780, "list"],
  [320, 560, "grid"],
  [320, 560, "list"],
])
  test(`the ${view} pop-up stays beside its mark and meets the accessibility rules at ${width}×${height}`, async ({ page, api }) => {
    await page.setViewportSize({ width, height });
    await open(page, view);
    await mark(page, "Tide Log").click();
    await expect(popup(page).locator("li")).toHaveCount(3);
    const fits = () =>
      popup(page).evaluate((host) => {
        const box = host.getBoundingClientRect(),
          at = document.querySelector('.explorer-shared[aria-expanded="true"]').getBoundingClientRect();
        return {
          inside: box.left >= 7.5 && box.top >= 7.5 && box.right <= innerWidth - 7.5 && box.bottom <= innerHeight - 7.5,
          apart: box.top >= at.bottom || box.bottom <= at.top,
        };
      });
    await expect.poll(fits, `${view} at ${width}`).toEqual({ inside: true, apart: true });
    const { violations } = await new AxeBuilder({ page }).include("cedar-shared-with").include('[data-resource-id="tide"]').analyze();
    expect(violations.map((each) => each.id), `${view} at ${width}`).toEqual([]);
  });

for (const view of ["grid", "list"])
  test(`the ${view} view looks as it was agreed with a pop-up open`, async ({ page, api }) => {
    await open(page, view);
    await mark(page, "Tide Log").click();
    await expect(popup(page).locator("li")).toHaveCount(3);
    await page.mouse.move(0, 0);
    if (comparePixels()) await expect(page).toHaveScreenshot(`shared-with-${view}.png`);
  });

test("on a phone, the pop-up leaves the name in view", async ({ page, api }) => {
  await page.setViewportSize({ width: 390, height: 780 });
  await open(page, "list", { items: items.map((each) => ({ ...each, isShared: true })) });
  for (const name of ["Bird Count", "Field Notes", "Soil Sample Form", "Tide Log"]) {
    await mark(page, name).click();
    await expect(popup(page).locator("li")).toHaveCount(3);
    const covers = () =>
      popup(page).evaluate((host) => {
        const box = host.getBoundingClientRect(),
          title = document.querySelector('.explorer-shared[aria-expanded="true"]').closest(".explorer-title").getBoundingClientRect();
        return box.top < title.bottom && box.bottom > title.top;
      });
    await expect.poll(covers, name).toBe(false);
    await page.keyboard.press("Escape");
  }
});

test("in a phone's list the mark follows the last word, and a row grows only when that line is full", async ({ page, api }) => {
  // Each name is a letter longer than the one before, so some leave the mark room and some do not.
  const named = (shared) =>
    Array.from({ length: 22 }, (_, i) => item(`more-${i}`, i % 2 ? "folder" : "template", `Soil sample ${"observations at site".slice(0, i + 1).trim()}`, shared));
  const state = await open(page, "list", { items: named(false) });
  const measure = () =>
    page.locator(".explorer-item").evaluateAll((rows) =>
      rows.map((row) => {
        const text = [...row.querySelector("[id^=resource-name-]").getClientRects()],
          icon = row.querySelector(".explorer-shared svg")?.getBoundingClientRect(),
          middle = icon && (icon.top + icon.bottom) / 2,
          last = text.at(-1);
        return {
          height: row.getBoundingClientRect().height,
          line: last.height,
          follows: !!icon && middle > last.top && middle < last.bottom && icon.left - last.right >= 6 && icon.left - last.right <= 10,
          starts: !!icon && middle >= last.bottom && Math.abs(icon.left - text[0].left) <= 1,
        };
      }),
    );
  for (const width of [430, 390, 320]) {
    await page.setViewportSize({ width, height: 900 });
    state.items = named(false);
    await page.reload();
    await expect(page.locator(".explorer-item")).toHaveCount(22);
    const before = await measure();
    state.items = named(true);
    await page.reload();
    await expect(page.locator(".explorer-shared")).toHaveCount(22);
    const after = await measure();
    for (const [row, at] of after.entries()) {
      expect(at.follows || at.starts, `the mark of row ${row} at ${width}`).toBe(true);
      if (at.follows) expect(at.height, `row ${row} at ${width}`).toBeCloseTo(before[row].height, 0);
      else expect(at.height, `row ${row} at ${width}`).toBeLessThanOrEqual(before[row].height + 17.5);
    }
    expect(after.some((at) => at.follows)).toBe(true);
    expect(after.some((at) => at.starts)).toBe(true);
  }
});

test("the highlight of a mark leaves the line of the name above it whole", async ({ page, api }) => {
  await page.setViewportSize({ width: 390, height: 780 });
  await open(page, "list", { items: items.map((each) => ({ ...each, isShared: true })) });
  const line = await rowOf(page, "soil").evaluate((row) => {
    const [first, ...more] = row.querySelector("[id^=resource-name-]").getClientRects(),
      button = row.querySelector(".explorer-shared").getBoundingClientRect();
    return { lines: more.length + 1, reaches: button.top < first.bottom, clip: { x: first.x, y: first.y, width: first.width, height: first.height } };
  });
  expect(line).toMatchObject({ lines: 2, reaches: true });
  const ink = async () => {
    const png = (await page.screenshot({ clip: line.clip })).toString("base64");
    return page.evaluate(async (data) => {
      const image = new Image();
      image.src = `data:image/png;base64,${data}`;
      await image.decode();
      const canvas = Object.assign(document.createElement("canvas"), { width: image.width, height: image.height }),
        context = canvas.getContext("2d");
      context.drawImage(image, 0, 0);
      const { data: pixels } = context.getImageData(0, 0, image.width, image.height);
      let dark = 0;
      for (let at = 0; at < pixels.length; at += 4) if (pixels[at] + pixels[at + 1] + pixels[at + 2] < 300) dark++;
      return dark;
    }, png);
  };
  await page.mouse.move(0, 0);
  const before = await ink();
  await mark(page, "Soil Sample Form").click();
  await expect(popup(page).locator("li")).toHaveCount(3);
  await page.mouse.move(0, 0);
  expect(before).toBeGreaterThan(50);
  expect(await ink()).toBeGreaterThanOrEqual(before);
});
