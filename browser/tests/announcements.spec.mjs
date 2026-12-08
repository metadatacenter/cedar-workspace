import { readFile } from "node:fs/promises";
import { test, expect, dashboard, resource } from "./fixtures.mjs";
import { focusedControl } from "./focus.mjs";
import { deletionPlan } from "./folder-deletion-fixture.mjs";

const items = Array.from({ length: 120 }, (_, index) => ({
  ...resource,
  "@id": `item-${index + 1}`,
  resourceType: "instance",
  "schema:name": `Record ${String(index + 1).padStart(3, "0")}`,
}));

/**
 * Home lists 120 records, 50 to a page, and none once filtered to fields. A search for "study" finds
 * one record and any other search none. The shared fixture answers everything else.
 */
async function listing(page) {
  await page.route("**/api/resource/**", (route) => {
    const url = new URL(route.request().url());
    if (url.pathname.endsWith("/folders/home/contents")) {
      const offset = Number(url.searchParams.get("offset") || 0);
      const resources = url.searchParams.get("resource_types") === "field" ? [] : items;
      return route.fulfill({
        json: { resources: resources.slice(offset, offset + 50), totalCount: resources.length, pathInfo: [] },
      });
    }
    if (url.pathname.endsWith("/search") && url.searchParams.has("q")) {
      const resources = url.searchParams.get("q") === "study" ? items.slice(0, 1) : [];
      return route.fulfill({ json: { resources, totalCount: resources.length, pathInfo: [] } });
    }
    const item = items.find((r) =>
      new RegExp(`/template-instances/${r["@id"]}(/report)?$`).test(url.pathname),
    );
    return item
      ? route.fulfill({ json: item, headers: { ETag: '"fixture-revision"' } })
      : route.fallback();
  });
}

/** Record every text the status region `selector` takes from now on. */
async function record(page, selector = ".listing-announcement") {
  await page.evaluate((selector) => {
    const region = document.querySelector(selector);
    window.__announcements = [];
    new MutationObserver(() => window.__announcements.push(region.textContent.trim())).observe(
      region,
      { childList: true, characterData: true, subtree: true },
    );
  }, selector);
  return () => page.evaluate(() => window.__announcements.filter(Boolean));
}

/** Expect focus on `control`, where the write left it, rather than on the page. */
const focusOn = (page, control) => expect.poll(() => focusedControl(page)).toBe(control);

test("a search, a filter and a page change announce their results once, without moving focus", async ({
  page,
  api,
}) => {
  await listing(page);
  await page.goto("/dashboard?view=list");
  await expect(page.getByText("Displaying 1–50 of 120", { exact: true })).toBeVisible();
  const region = page.locator(".listing-announcement");
  // A polite region waits for the screen reader to finish what it is saying.
  await expect(region).toHaveAttribute("aria-live", "polite");
  await expect(region).toHaveText("");
  const announced = await record(page);

  const search = page.getByRole("textbox", { name: "Search workspace" });
  await search.fill("study");
  await search.press("Enter");
  await expect(region).toHaveText("Displaying 1–1 of 1");
  await expect(search).toBeFocused();
  await search.fill("nothing");
  await search.press("Enter");
  await expect(region).toHaveText("No items found.");
  await expect(search).toBeFocused();

  await page.getByRole("link", { name: "Home", exact: true }).click();
  await expect(region).toHaveText("Displaying 1–50 of 120");
  const type = page.locator("cedar-filter-chip").first().getByRole("button").first();
  await type.click();
  await page.getByRole("checkbox", { name: "Field", exact: true }).check();
  await page.getByRole("button", { name: "Apply", exact: true }).click();
  await expect(region).toHaveText("No items found.");
  await expect(type).toBeFocused();
  await page.getByRole("button", { name: "Clear type filter" }).click();
  await expect(region).toHaveText("Displaying 1–50 of 120");

  await page.getByRole("button", { name: "Next", exact: true }).click();
  await expect(region).toHaveText("Displaying 51–100 of 120");

  // Selecting, opening the Information panel and refreshing change no result, so nothing is said.
  await page.getByRole("row", { name: /Record 051/ }).click();
  await expect(page.getByRole("complementary", { name: "Resource information" })).toContainText("Record 051");
  await page.getByRole("button", { name: "Refresh workspace", exact: true }).click();
  await expect(page.locator(".table-scroll")).toHaveAttribute("aria-busy", "false");
  expect(await announced()).toEqual([
    "Displaying 1–1 of 1",
    "No items found.",
    "Displaying 1–50 of 120",
    "No items found.",
    "Displaying 1–50 of 120",
    "Displaying 51–100 of 120",
  ]);
});

test("Groups says each outcome once, leaves focus on a control, and leaves a failure to its alert", async ({
  page,
  api,
}) => {
  await page.goto("/groups");
  const region = page.locator(".groups-announcement");
  await expect(region).toHaveAttribute("aria-live", "polite");
  await expect(region).toHaveText("");
  const announced = await record(page, ".groups-announcement");
  const toast = page.locator(".toast");
  const confirmation = page.locator("dialog.confirmation-dialog");

  await page.getByRole("tab", { name: "Create group", exact: true }).click();
  await page.getByLabel("Group name", { exact: true }).fill("Research team");
  const create = page.getByRole("button", { name: "Create group", exact: true });
  await create.click();
  await expect(region).toHaveText("Group created.");
  // The toast shows the outcome the region says, and has no live region of its own, so it is said once.
  await expect(toast).toHaveText("Group created.");
  await expect(toast).not.toHaveAttribute("role");
  await expect(toast).not.toHaveAttribute("aria-live");
  await expect(page.locator("cedar-toast [role=status]")).toHaveCount(0);
  // The emptied name leaves Create disabled, so focus goes to the name for the next group.
  await focusOn(page, 'textbox "Group name"');

  const sam = page.locator(".groups-member-row").filter({ hasText: "Sam Curator" });
  const bin = sam.getByRole("button", { name: "Remove Sam Curator from the group", exact: true });
  await bin.click();
  await confirmation.getByRole("button", { name: "Yes", exact: true }).click();
  await expect(region).toHaveText("Sam Curator removed from the group.");
  await expect(toast).toHaveText("Group members saved.");
  await focusOn(page, 'button "Remove Alex Researcher from the group"');

  const picker = page.getByRole("combobox", { name: "Add a member", exact: true });
  await picker.fill("Sam");
  await page.getByRole("option", { name: "Sam Curator", exact: true }).click();
  const add = page.getByRole("button", { name: "Add member", exact: true });
  await add.click();
  await expect(region).toHaveText("Sam Curator added to the group.");
  await focusOn(page, 'combobox "Add a member"');

  const administrator = sam.getByRole("checkbox", { name: "Sam Curator is a Group Administrator", exact: true });
  await administrator.click();
  await confirmation.getByRole("button", { name: "Yes", exact: true }).click();
  await expect(region).toHaveText("Sam Curator is now a Group Administrator.");
  // The write disabled the checkbox, and focus returns to it.
  await focusOn(page, 'checkbox "Sam Curator is a Group Administrator"');
  await administrator.click();
  await confirmation.getByRole("button", { name: "Yes", exact: true }).click();
  await expect(region).toHaveText("Sam Curator is no longer a Group Administrator.");
  await focusOn(page, 'checkbox "Sam Curator is a Group Administrator"');

  const name = page.getByLabel("Name", { exact: true });
  await name.fill("Renamed team");
  const save = page.getByRole("button", { name: "Save", exact: true });
  await save.click();
  await expect(region).toHaveText("Group details saved.");
  await focusOn(page, 'button "Save"');

  // A failure clears the region and is said by its alert alone.
  api.fail = true;
  await name.fill("Refused name");
  await save.click();
  await expect(page.getByRole("alert")).toContainText("This item changed since it was read.");
  await expect(region).toHaveText("");
  api.fail = false;
  await page.getByRole("button", { name: "Reload group", exact: true }).click();
  await expect(page.getByRole("alert")).toHaveCount(0);

  await page.getByRole("tab", { name: "Delete group", exact: true }).click();
  const find = page.getByRole("tabpanel", { name: "Delete group", exact: true }).getByRole("combobox", { name: "Group name", exact: true });
  await find.fill("Research");
  await find.press("Enter");
  await page.getByRole("button", { name: "Delete group", exact: true }).click();
  await confirmation.getByRole("button", { name: "Yes", exact: true }).click();
  await expect(region).toHaveText("Group deleted.");
  // The deleted group's details go with it, so focus goes to the tab's first control.
  await focusOn(page, 'combobox "Group name"');

  expect(await announced()).toEqual([
    "Group created.",
    "Sam Curator removed from the group.",
    "Sam Curator added to the group.",
    "Sam Curator is now a Group Administrator.",
    "Sam Curator is no longer a Group Administrator.",
    "Group details saved.",
    "Group deleted.",
  ]);
});

test("each description save is said once, leaves focus on the description, and a failed one is said by its alert alone", async ({
  page,
  api,
}) => {
  await dashboard(page);
  await page.getByRole("row", { name: /^Template Study metadata/ }).click();
  const panel = page.getByRole("complementary", { name: "Resource information" });
  const region = panel.locator("cedar-description-editor [role=status]");
  await expect(region).toHaveAttribute("aria-live", "polite");
  await expect(region).toHaveText("");
  const announced = await record(page, "cedar-description-editor [role=status]");
  const description = panel.getByRole("textbox", { name: "Description", exact: true });
  const save = panel.getByRole("button", { name: "Save", exact: true });
  const toast = page.locator(".toast");

  await expect(description).toBeEnabled();
  await description.fill("A first description");
  await save.click();
  await expect(region).toHaveText("Description saved.");
  // The toast shows the outcome the region says, and its own region stays empty, so it is said once.
  await expect(toast).toHaveText("Description saved.");
  await expect(toast).not.toHaveAttribute("role");
  await expect(page.locator("cedar-toast [role=status]")).toHaveText("");
  // Saving removes Save, so focus goes to the description.
  await focusOn(page, 'textbox "Description"');
  await expect(description).toBeEnabled();
  await description.fill("A second description");
  await save.click();
  await expect(save).toHaveCount(0);
  await expect.poll(announced).toEqual(["Description saved.", "Description saved."]);
  await focusOn(page, 'textbox "Description"');

  api.fail = true;
  await expect(description).toBeEnabled();
  await description.fill("A refused description");
  await save.click();
  await expect(panel.getByRole("alert")).toBeVisible();
  await expect(region).toHaveText("");
  expect(await announced()).toEqual(["Description saved.", "Description saved."]);
});

/**
 * Record, from the first script of each page loaded, each status region Workspace keeps: the text it
 * held when it entered the page, and each text it said after. A screen reader may say nothing for a
 * region that enters the page holding its text. Loading another page starts the record again.
 */
async function watchRegions(page) {
  await page.addInitScript(() => {
    window.__regions = [];
    const seen = new WeakSet();
    const visit = (node) => {
      if (!(node instanceof Element)) return;
      for (const region of [node, ...node.querySelectorAll("cedar-status")]) {
        if (region.localName !== "cedar-status" || seen.has(region)) continue;
        seen.add(region);
        const entry = { entered: region.textContent, said: [] };
        window.__regions.push(entry);
        new MutationObserver(() => {
          const text = region.textContent.trim();
          if (text) entry.said.push(text);
        }).observe(region, { childList: true, characterData: true, subtree: true });
      }
    };
    new MutationObserver((records) => records.forEach((record) => record.addedNodes.forEach(visit))).observe(
      document,
      { childList: true, subtree: true },
    );
  });
  return {
    /** Every text this page's regions have said, in the order each region entered the page. */
    said: () => page.evaluate(() => window.__regions.flatMap((entry) => entry.said)),
    /** The texts this page's regions held when they entered it, which is always none. */
    entered: () => page.evaluate(() => [...new Set(window.__regions.map((entry) => entry.entered))]),
  };
}

/** Whether every status region `locator` finds is drawn as nothing: clipped to a pixel at most. */
const drawnAsNothing = (locator) =>
  locator.evaluateAll((regions) =>
    regions.every((region) => {
      const box = region.getBoundingClientRect(),
        style = getComputedStyle(region);
      return box.width <= 1 && box.height <= 1 && style.position === "absolute" && style.clipPath === "inset(50%)";
    }),
  );

test("a notice that repeats the one before it is shown and said again, for a fresh six seconds", async ({
  page,
  api,
}) => {
  await page.addInitScript(() =>
    Object.defineProperty(navigator, "clipboard", { value: { writeText: async () => {} } }),
  );
  await page.clock.install();
  await dashboard(page);
  await page.getByRole("row", { name: /^Template Study metadata/ }).click();
  const copy = page
    .getByRole("complementary", { name: "Resource information" })
    .getByRole("button", { name: "Copy identifier", exact: true });
  const toast = page.locator(".toast");
  const region = page.locator("cedar-toast [role=status]");
  await expect(region).toHaveText("");
  await record(page, "cedar-toast [role=status]");
  // Every text the region takes, the empty ones included.
  const texts = () => page.evaluate(() => window.__announcements);
  await copy.click();
  await expect(toast).toHaveText("ID copied.");
  await expect(region).toHaveText("ID copied.");

  // While the toast still shows, the same notice empties the region and fills it again, which a
  // screen reader needs to say the same words twice.
  await page.clock.runFor(3000);
  await expect(toast).toBeVisible();
  await copy.click();
  await expect.poll(texts).toEqual(["ID copied.", "", "ID copied."]);
  await expect(toast).toHaveText("ID copied.");
  // The toast stays past the end of the first one's six seconds, for six of its own.
  await page.clock.runFor(5000);
  await expect(toast).toBeVisible();
  await page.clock.runFor(1100);
  await expect(toast).toHaveCount(0);
  await expect(region).toHaveText("");

  // Once the toast has gone, the same notice brings it back.
  await copy.click();
  await expect(toast).toHaveText("ID copied.");
  await expect.poll(texts).toEqual(["ID copied.", "", "ID copied.", "", "ID copied."]);
});

test("each toast says its message from a status region already in the page", async ({ page, api }) => {
  const regions = await watchRegions(page);
  await page.addInitScript(() =>
    Object.defineProperty(navigator, "clipboard", { value: { writeText: async () => {} } }),
  );
  await dashboard(page);
  const region = page.locator("cedar-toast [role=status]");
  const toast = page.locator(".toast");
  // On an ordinary page the region is there, empty and drawn as nothing, and there is no toast.
  await expect(region).toHaveText("");
  await expect(region).toHaveAttribute("aria-live", "polite");
  expect(await drawnAsNothing(region)).toBe(true);
  await expect(toast).toHaveCount(0);

  await page.getByRole("button", { name: "Actions for Study metadata", exact: true }).click();
  await page.locator(".resource-menu").getByRole("button", { name: "Rename", exact: true }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Save", exact: true }).click();
  await expect(toast).toHaveText("Saved.");
  await expect(region).toHaveText("Saved.");
  // The toast only shows the message, so it is said once.
  await expect(toast).not.toHaveAttribute("role");
  await expect(toast).not.toHaveAttribute("aria-live");

  await page.getByRole("button", { name: "Actions for Study metadata", exact: true }).click();
  await page.locator(".resource-menu").getByRole("button", { name: "Permissions…", exact: true }).click();
  const dialog = page.getByRole("dialog");
  const dialogRegion = dialog.locator("cedar-toast [role=status]");
  await expect(dialog.getByRole("combobox", { name: "Role for Sam Curator" })).toBeEnabled();
  await expect(dialogRegion).toHaveText("");
  await expect(dialog.locator(".toast")).toHaveCount(0);
  await dialog.getByRole("combobox", { name: "Role for Sam Curator" }).selectOption("editor");
  await expect(dialog.locator(".toast")).toHaveText("Permissions saved.");
  await expect(dialogRegion).toHaveText("Permissions saved.");
  await page.getByRole("button", { name: "Done", exact: true }).click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  expect(await regions.entered()).toEqual([""]);
  expect(await regions.said()).toEqual(expect.arrayContaining(["Saved.", "Permissions saved."]));

  await page.goto("/profile");
  const accountRegion = page.locator("cedar-toast [role=status]");
  await expect(page.getByRole("button", { name: "Copy First name", exact: true })).toBeVisible();
  await expect(accountRegion).toHaveText("");
  // The page says it is loading when its account arrives after its status region speaks, which
  // depends on how busy the machine is. Only what the toast adds is this test's concern.
  const settled = await regions.said();
  await page.getByRole("button", { name: "Copy First name", exact: true }).click();
  await expect(toast).toHaveText("Copied.");
  await expect(accountRegion).toHaveText("Copied.");
  expect(await regions.entered()).toEqual([""]);
  expect(await regions.said()).toEqual([...settled, "Copied."]);
  // A second copy repeats the notice, which is shown and said again.
  await page.getByRole("button", { name: "Copy First name", exact: true }).click();
  await expect.poll(() => regions.said()).toEqual([...settled, "Copied.", "Copied."]);
  await expect(toast).toHaveText("Copied.");

  await page.goto("/instances/edit/instance");
  await expect(page.getByLabel("Instance name")).toHaveValue("Study record");
  await expect(page.locator("cedar-toast [role=status]")).toHaveText("");
  await expect(toast).toHaveCount(0);
  expect(await regions.entered()).toEqual([""]);
});

test("loading statuses are said from status regions already in the page, outside what is busy", async ({
  page,
  api,
}) => {
  const regions = await watchRegions(page);
  let release, gate = Promise.resolve();
  const hold = () => (gate = new Promise((resolve) => (release = resolve)));
  await page.route("**/api/user/users/owner", async (route) => {
    await gate;
    await route.fallback();
  });
  await page.route("**/api/resource/folders/home/contents?**", async (route) => {
    await gate;
    await route.fallback();
  });
  await page.route("**/api/resource/search?**", async (route) => {
    await gate;
    await route.fallback();
  });

  // The page waits for the account before it shows the workspace.
  hold();
  await page.goto("/dashboard?view=list");
  const connecting = page.locator("p.loading");
  await expect(connecting).toHaveText("Connecting to your workspace…");
  await expect(connecting).not.toHaveAttribute("role");
  const pageRegion = page.locator("cedar-workspace-page > cedar-status");
  await expect(pageRegion).toHaveText("Connecting to your workspace…");
  release();
  await expect(pageRegion).toHaveText("");

  // The listing is busy while it loads, so its region is in the footer beside it.
  await expect(page.locator(".table-scroll")).toHaveAttribute("aria-busy", "false");
  const listingRegion = page.locator(".paging > cedar-status");
  await expect(listingRegion).toHaveText("");
  hold();
  await page.getByRole("button", { name: "Refresh workspace", exact: true }).click();
  await expect(listingRegion).toHaveText("Refreshing…");
  release();
  await expect(listingRegion).toHaveText("");
  hold();
  const search = page.getByRole("textbox", { name: "Search workspace" });
  await search.fill("study");
  await search.press("Enter");
  const loading = page.locator(".table-scroll p.empty");
  await expect(loading).toHaveText("Loading…");
  await expect(loading).not.toHaveAttribute("role");
  await expect(listingRegion).toHaveText("Loading…");
  release();
  await expect(listingRegion).toHaveText("");
  await expect(loading).toHaveCount(0);
  // Nothing is busy, so no status region holds any text, and each is drawn as nothing.
  const all = page.locator("cedar-status");
  expect(await all.evaluateAll((found) => found.map((region) => region.textContent))).toEqual(
    ["", "", ""],
  );
  expect(await drawnAsNothing(all)).toBe(true);
  expect(await regions.entered()).toEqual([""]);
  expect(await regions.said()).toEqual(
    expect.arrayContaining(["Connecting to your workspace…", "Refreshing…", "Loading…"]),
  );

  // Groups says it is loading a group from its own region.
  await page.goto("/groups");
  const groupsRegion = page.locator(".groups-content > cedar-status");
  const find = page.getByRole("combobox", { name: "Find a group", exact: true });
  await expect(find).toBeEnabled();
  await expect(groupsRegion).toHaveText("");
  let releaseGroup;
  await page.route("**/api/group/groups/team", async (route) => {
    await new Promise((resolve) => (releaseGroup = resolve));
    await route.fallback();
  });
  await find.fill("Research");
  await find.press("Enter");
  const groupLoading = page.locator(".groups-content > p").filter({ hasText: "Loading…" });
  await expect(groupLoading).toBeVisible();
  await expect(groupLoading).not.toHaveAttribute("role");
  await expect(groupsRegion).toHaveText("Loading…");
  releaseGroup();
  await expect(groupsRegion).toHaveText("");
  expect(await regions.entered()).toEqual([""]);
});

test("a dialog says what it is preparing from a status region that enters it empty", async ({ page, api }) => {
  const regions = await watchRegions(page);
  await dashboard(page);
  let release;
  await page.route("**/api/resource/templates/template/permissions", async (route) => {
    if (route.request().method() === "GET") await new Promise((resolve) => (release = resolve));
    await route.fallback();
  });
  await page.getByRole("button", { name: "Actions for Study metadata", exact: true }).click();
  await page.locator(".resource-menu").getByRole("button", { name: "Permissions…", exact: true }).click();
  const dialog = page.getByRole("dialog");
  const busy = dialog.locator(".permissions-body > cedar-status");
  await expect(busy).toHaveText("Loading…");
  const loading = dialog.locator(".permissions-body > p").filter({ hasText: "Loading…" });
  await expect(loading).toBeVisible();
  await expect(loading).not.toHaveAttribute("role");
  release();
  await expect(busy).toHaveText("");
  await dialog.getByRole("combobox", { name: "Role for Sam Curator" }).selectOption("editor");
  await expect(dialog.locator(".toast")).toHaveText("Permissions saved.");
  await page.getByRole("button", { name: "Done", exact: true }).click();
  await expect(page.getByRole("dialog")).toHaveCount(0);

  // The Copy dialog hides all but its loading status while it reads the folders to copy into.
  let releaseFolders;
  await page.route("**/api/resource/folders/*/contents?**", async (route) => {
    if (new URL(route.request().url()).searchParams.get("resource_types") === "folder")
      await new Promise((resolve) => (releaseFolders = resolve));
    await route.fallback();
  });
  await page.getByRole("button", { name: "Actions for Study metadata", exact: true }).click();
  await page.locator(".resource-menu").getByRole("button", { name: "Copy", exact: true }).click();
  const copy = page.locator("cedar-resource-dialog dialog");
  await expect(copy).toHaveClass(/is-preparing/);
  const preparing = copy.locator(".dialog-preparing-status");
  await expect(preparing).toHaveText("Loading…");
  await expect(preparing).not.toHaveAttribute("role");
  await expect(copy.locator(":scope > cedar-status")).toHaveText("Loading…");
  // A screen reader holds back what a busy part of the page says, so the region is outside it.
  await expect(copy.locator("form")).toHaveAttribute("aria-busy", "true");
  expect(await copy.locator(":scope > cedar-status").evaluate((el) => !!el.closest('[aria-busy="true"]'))).toBe(false);
  releaseFolders();
  await expect(copy).not.toHaveClass(/is-preparing/);
  await expect(copy.locator(":scope > cedar-status")).toHaveText("");
  await copy.getByRole("button", { name: "Close dialog", exact: true }).click();
  await expect(page.getByRole("dialog")).toHaveCount(0);

  // So does the preview while it reads the artifact.
  let releaseArtifact;
  await page.route("**/api/resource/templates/template", async (route) => {
    await new Promise((resolve) => (releaseArtifact = resolve));
    await route.fallback();
  });
  await page.getByRole("button", { name: "Preview Study metadata", exact: true }).click();
  const preview = page.locator("dialog.artifact-preview");
  await expect(preview).toHaveClass(/is-preparing/);
  await expect(preview.locator(".dialog-preparing-status > span")).not.toHaveAttribute("role");
  await expect(preview.locator(":scope > cedar-status")).toHaveText("Loading…");
  releaseArtifact();
  await expect(preview).not.toHaveClass(/is-preparing/);
  await expect(preview.locator(":scope > cedar-status")).toHaveText("");

  expect(await regions.entered()).toEqual([""]);
  expect(await regions.said()).toEqual(
    expect.arrayContaining(["Loading…", "Saving permissions…", "Permissions saved."]),
  );
});

test("a dialog's notices and its folder list's loading row are said from regions already in it", async ({
  page,
  api,
}) => {
  const regions = await watchRegions(page);
  const folder = (id, name) => ({
    "@id": id,
    resourceType: "folder",
    "schema:name": name,
    currentUserPermissions: { capabilities: ["copyIntoFolder", "moveIntoFolder"] },
  });
  const home = folder("home", "My workspace"),
    archive = folder("archive", "Archive");
  // While set, home's folders are held until it is opened.
  let homeHeld = null;
  // The folder list reads home, which holds Archive, and Archive, which holds no folders.
  await page.route("**/api/resource/folders/*/contents?**", async (route) => {
    const url = new URL(route.request().url());
    if (url.searchParams.get("resource_types") !== "folder") return route.fallback();
    const inArchive = url.pathname.includes("/archive/");
    if (!inArchive && homeHeld) await homeHeld;
    const resources = inArchive ? [] : [archive];
    return route.fulfill({
      json: { resources, totalCount: resources.length, pathInfo: inArchive ? [home, archive] : [home] },
    });
  });
  await page.route("**/api/resource/folders/archive", (route) => route.fulfill({ json: archive }));
  await dashboard(page);

  // The Permissions dialog's person picker says when nothing matches.
  await page.getByRole("button", { name: "Actions for Study metadata", exact: true }).click();
  await page.locator(".resource-menu").getByRole("button", { name: "Permissions…", exact: true }).click();
  const permissions = page.getByRole("dialog");
  const picker = permissions.getByRole("combobox", { name: "User or group", exact: true });
  const pickerRegion = permissions.locator("cedar-group-picker > cedar-status");
  await expect(picker).toBeEnabled();
  await expect(pickerRegion).toHaveText("");
  await picker.fill("absent user");
  const none = permissions.locator("cedar-group-picker p");
  await expect(none).toHaveText("No matches found.");
  await expect(none).not.toHaveAttribute("role");
  await expect(pickerRegion).toHaveText("No matches found.");
  await picker.fill("");
  await expect(pickerRegion).toHaveText("");
  await page.getByRole("button", { name: "Done", exact: true }).click();
  await expect(page.getByRole("dialog")).toHaveCount(0);

  // The Copy dialog's folder list says it is loading while it shows a loading row.
  await page.getByRole("button", { name: "Actions for Study metadata", exact: true }).click();
  await page.locator(".resource-menu").getByRole("button", { name: "Copy", exact: true }).click();
  const copy = page.locator("cedar-resource-dialog dialog");
  await expect(copy).not.toHaveClass(/is-preparing/);
  const listRegion = copy.locator("cedar-folder-list > cedar-status");
  await expect(listRegion).toHaveText("");
  await copy.locator(".folder-name").filter({ hasText: "Archive" }).click();
  const row = copy.locator(".folder-scroll td[colspan]");
  await expect(row).toHaveText("No subfolders");
  let releaseHome;
  homeHeld = new Promise((resolve) => (releaseHome = resolve));
  await copy.locator(".breadcrumbs button").first().click();
  await expect(row).toHaveText("Loading…");
  await expect(row).not.toHaveAttribute("role");
  await expect(listRegion).toHaveText("Loading…");
  releaseHome();
  homeHeld = null;
  await expect(copy.locator(".folder-name")).toHaveText(["Archive"]);
  await expect(listRegion).toHaveText("");
  await copy.getByRole("button", { name: "Close dialog", exact: true }).click();
  await expect(page.getByRole("dialog")).toHaveCount(0);

  // The Rename dialog says when its revision must be reloaded before saving again.
  await page.getByRole("button", { name: "Actions for Study metadata", exact: true }).click();
  await page.locator(".resource-menu").getByRole("button", { name: "Rename", exact: true }).click();
  const rename = page.locator("cedar-resource-dialog dialog");
  const dialogRegion = rename.locator(":scope > cedar-status");
  await expect(rename.getByRole("button", { name: "Save", exact: true })).toBeEnabled();
  await expect(dialogRegion).toHaveText("");
  api.fail = true;
  await rename.getByRole("textbox").first().fill("Renamed");
  await rename.getByRole("button", { name: "Save", exact: true }).click();
  const recover = "Reload the current revision before saving again. Your edits will be kept.";
  const notice = rename.locator("form > p").filter({ hasText: recover });
  await expect(notice).toBeVisible();
  await expect(notice).not.toHaveAttribute("role");
  await expect(dialogRegion).toHaveText(recover);

  expect(await regions.entered()).toEqual([""]);
  expect(await regions.said()).toEqual(expect.arrayContaining(["No matches found.", "Loading…", recover]));
});

test("the preview says a trial saves nothing from its region once the trial has loaded", async ({
  page,
  api,
}) => {
  const regions = await watchRegions(page);
  const { template } = JSON.parse(
    await readFile(new URL("../fixtures/preview.json", import.meta.url), "utf8"),
  );
  // The preview runs the installed CEE bundle on a whole template.
  await page.route("**/third_party_components/**", (route) =>
    route.fulfill({
      path: new URL("../../node_modules/cedar-embeddable-editor/cedar-embeddable-editor.js", import.meta.url)
        .pathname,
      contentType: "text/javascript",
    }),
  );
  await page.route("**/api/resource/templates/template", (route) => route.fulfill({ json: template }));
  await dashboard(page);
  await page.getByRole("button", { name: "Preview Study metadata", exact: true }).click();
  const preview = page.locator("dialog.artifact-preview");
  const region = preview.locator(":scope > cedar-status");
  // Opening the preview loads and starts the real CEE bundle, which can take longer than the
  // default 5 s on a loaded machine.
  await expect(preview).not.toHaveClass(/is-preparing/, { timeout: 15000 });
  await expect(region).toHaveText("");
  await preview.getByRole("button", { name: "Try out", exact: true }).click();
  await expect(preview).not.toHaveClass(/is-preparing/);
  const notice = preview.locator(".try-out-notice");
  await expect(notice).toContainText("nothing is saved");
  await expect(notice).not.toHaveAttribute("role");
  await expect(region).toHaveText(
    "Try it out — nothing is saved. Leaving this mode discards your entries.",
  );
  await preview.getByRole("button", { name: "Back to preview", exact: true }).click();
  await expect(notice).toHaveCount(0);
  await expect(region).toHaveText("");
  expect(await regions.entered()).toEqual([""]);
});

test("the metadata editor says its save status and notices from regions already in the page", async ({
  page,
  api,
}) => {
  const regions = await watchRegions(page);
  await page.goto("/instances/edit/instance");
  const name = page.getByLabel("Instance name", { exact: true });
  await expect(name).toHaveValue("Study record");
  // The visible save status is hidden from assistive technology, so the region beside it says it once.
  const status = page.locator(".metadata-save-status");
  const statusRegion = page.locator(".metadata-toolbar > cedar-status");
  await expect(status).toHaveText("Unmodified");
  await expect(status).toHaveAttribute("aria-hidden", "true");
  await expect(statusRegion).toHaveText("Unmodified");
  await name.fill("Recover this name");
  await expect(status).toHaveText("Modified");
  await expect(statusRegion).toHaveText("Modified");
  const draftRegion = page.locator(".metadata-content > cedar-status").first();
  expect(await regions.entered()).toEqual([""]);
  expect(await regions.said()).toEqual(expect.arrayContaining(["Unmodified", "Modified"]));

  // Leaving with unsaved input keeps a draft, which the page offers when it opens again.
  page.on("dialog", (dialog) => dialog.accept());
  await page.reload();
  await expect(name).toHaveValue("Study record");
  const draft = "A recovery draft is available for this record. Restore it or explicitly discard it before saving.";
  const offer = page.locator("p.alert").filter({ hasText: "A recovery draft is available" });
  await expect(offer).toBeVisible();
  await expect(offer).not.toHaveAttribute("role");
  await expect(draftRegion).toHaveText(draft);
  await page.getByRole("button", { name: "Discard recovery draft", exact: true }).click();
  await page.locator("dialog.confirmation-dialog button.primary").click();
  await expect(offer).toHaveCount(0);
  await expect(draftRegion).toHaveText("");
  expect(await regions.entered()).toEqual([""]);

  // Read-only access is said by a region, and its notice is hidden from assistive technology.
  await page.route("**/api/resource/template-instances/instance/report", (route) =>
    route.fulfill({ json: { currentUserPermissions: { capabilities: [] } } }),
  );
  await page.goto("/instances/edit/instance");
  await expect(name).toHaveValue("Study record");
  const readOnly = page.locator("p").filter({ hasText: "You have read-only access to this metadata." });
  await expect(readOnly).toBeVisible();
  await expect(readOnly).toHaveAttribute("aria-hidden", "true");
  await expect(page.getByRole("status").filter({ hasText: "You have read-only access to this metadata." })).toHaveCount(1);
  expect(await regions.entered()).toEqual([""]);
});

test("the footer states the page on screen while the next loads, and a page that fails states no range", async ({
  page,
  api,
}) => {
  await listing(page);
  // Page two's response waits for the test, and page three's request gets no answer.
  let release;
  const held = new Promise((resolve) => (release = resolve));
  await page.route(/\/folders\/home\/contents\?.*offset=(50|100)\b/, async (route) => {
    if (new URL(route.request().url()).searchParams.get("offset") === "100") return route.abort("failed");
    await held;
    return route.fallback();
  });
  await page.goto("/dashboard?view=list");
  const paging = page.locator(".paging");
  await expect(paging).toContainText("Displaying 1–50 of 120");
  await page.getByRole("button", { name: "Next", exact: true }).click();
  await expect(page.locator(".table-scroll")).toHaveAttribute("aria-busy", "true");
  await expect(paging).toContainText("Displaying 1–50 of 120");
  release();
  await expect(paging).toContainText("Displaying 51–100 of 120");
  await page.getByRole("button", { name: "Next", exact: true }).click();
  await expect(page.getByRole("alert")).toBeVisible();
  await expect(paging).not.toContainText("Displaying");
  await expect(page.getByText("No items found.", { exact: true })).toHaveCount(0);
});

test("the delete dialog says it is checking and deleting from outside the part it marks busy", async ({ page, api }) => {
  let releasePlan, releaseDeletion;
  await page.route("**/api/resource/folders/home/contents?*", (route) =>
    route.fulfill({
      json: {
        resources: [{ ...resource, "@id": "folder", resourceType: "folder", "schema:name": "Study folder" }],
        totalCount: 1,
        pathInfo: [],
      },
    }),
  );
  await page.route("**/api/resource/folders/folder", (route) =>
    route.fulfill({ json: { ...resource, "@id": "folder", resourceType: "folder", "schema:name": "Study folder" } }),
  );
  await page.route("**/api/resource/folders/folder/deletion", async (route) => {
    if (route.request().method() === "POST") {
      await new Promise((resolve) => (releaseDeletion = resolve));
      return route.fulfill({ json: { status: "completed", deleted: deletionPlan.counts, remaining: 0 } });
    }
    await new Promise((resolve) => (releasePlan = resolve));
    return route.fulfill({ json: deletionPlan });
  });
  await page.goto("/dashboard");
  await page.getByRole("button", { name: "Actions for Study folder", exact: true }).click();
  await page.locator(".resource-menu").getByRole("button", { name: "Delete", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Delete", exact: true });
  const status = dialog.locator(":scope > cedar-status");
  const insideBusy = () => status.evaluate((el) => !!el.closest('[aria-busy="true"]'));
  await expect(status).toHaveText("Checking every folder, artifact, permission and template reference…");
  await expect(dialog.locator(".deletion-body")).toHaveAttribute("aria-busy", "true");
  expect(await insideBusy()).toBe(false);
  releasePlan();
  await expect(status).toHaveText("");
  await dialog.getByRole("button", { name: "Delete folder and contents", exact: true }).click();
  await expect(status).toHaveText("Deleting the confirmed items…");
  await expect(dialog.locator(".deletion-body")).toHaveAttribute("aria-busy", "true");
  expect(await insideBusy()).toBe(false);
  releaseDeletion();
  await expect(dialog).toBeHidden();
});
