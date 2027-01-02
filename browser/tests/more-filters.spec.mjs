import { comparePixels } from "./browser-tags.mjs";
import { test, expect, dashboard, filterChoices } from "./fixtures.mjs";
import { focusedControl } from "./focus.mjs";

const more = (page) => page.getByRole("button", { name: "More filters", exact: true });
const menu = (page) => page.getByRole("dialog", { name: "More filters", exact: true });
const popover = (page, filter) => page.getByRole("dialog", { name: `Filter by ${filter}`, exact: true });
const apply = (page) => page.getByRole("button", { name: "Apply", exact: true });
/** What the chips after the version say, in their order. */
const chips = (page) => page.locator("cedar-filter-chip.added").getByRole("button").and(page.locator("button:not(.clear)"));
/** Choose a filter from the menu, finding it by name as its later ones are. */
async function choose(page, filter) {
  await more(page).click();
  await menu(page).getByRole("textbox", { name: "Find a filter" }).fill(filter);
  await menu(page).getByRole("button", { name: filter, exact: true }).click();
  await expect(menu(page)).toBeHidden();
}
/** What the last listing asked for, apart from what every listing does. */
const asked = (listings) => {
  const query = new URLSearchParams(listings.at(-1)?.searchParams);
  for (const param of ["sort", "limit", "offset"]) query.delete(param);
  return Object.fromEntries(query);
};

test("with no new filter set the page shows nothing new but the More filters chip", async ({ page, api }) => {
  const listings = await filterChoices(page, api);
  await dashboard(page);
  const toolbar = page.getByRole("group", { name: "Resource filters", exact: true });
  await expect(toolbar.getByRole("button")).toHaveText(["Type", "Last modified", "More filters"]);
  await expect(more(page)).toHaveAttribute("aria-expanded", "false");
  await expect(toolbar.locator(".clear")).toHaveCount(0);
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(page.getByRole("alert")).toHaveCount(0);
  expect(listings.at(-1).pathname).toBe("/api/resource/folders/home/contents");
  expect(asked(listings)).toEqual({});
});

test("the menu lists ten filters, all 18 when asked, and finds one by name", async ({ page, api }) => {
  await filterChoices(page, api);
  await dashboard(page);
  await more(page).click();
  const group = (name) => menu(page).getByRole("group", { name, exact: true }).getByRole("button");
  await expect(menu(page).getByRole("textbox", { name: "Find a filter" })).toBeFocused();
  await expect(group("Any resource")).toHaveText(["Created", "Category", "Status", "Folder", "Owner"]);
  await expect(group("Value constraints and fields")).toHaveText(["Answer", "Number of answers", "Vocabulary"]);
  await expect(group("Instances")).toHaveText(["Template", "Field value"]);
  await menu(page).getByRole("button", { name: "Show all 18 filters" }).click();
  await expect(group("Any resource")).toHaveText([
    "Created", "Category", "Status", "Folder", "Version range", "OpenView", "Search in", "Owner", "Created by",
  ]);
  await expect(group("Value constraints and fields")).toHaveText([
    "Answer", "Number of answers", "Vocabulary", "Datatype", "Source", "Rule kind",
  ]);
  await expect(group("Instances")).toHaveText(["Template", "Field value", "Yes/No answer"]);
  // The other two groups stand to the right of the first.
  const [left, right] = await Promise.all(
    ["Any resource", "Instances"].map((name) => menu(page).getByRole("group", { name }).boundingBox()),
  );
  expect(right.x).toBeGreaterThanOrEqual(left.x + left.width);
  // Wider, the menu still ends where the listing does, rather than over the details beside it.
  const edge = async (part) => part.boundingBox().then((box) => box.x + box.width);
  await expect.poll(async () => (await edge(menu(page))) <= (await edge(page.locator(".explorer-toolbar")))).toBe(true);
  // The wider state lasts while the page is open.
  await page.keyboard.press("Escape");
  await expect(more(page)).toBeFocused();
  await more(page).click();
  await expect(menu(page).getByRole("button", { name: "Show fewer" })).toBeVisible();
  await menu(page).getByRole("button", { name: "Show fewer" }).click();
  await expect(group("Instances")).toHaveText(["Template", "Field value"]);
  await menu(page).getByRole("textbox").fill("an");
  await expect(menu(page).locator("[data-filter]")).toHaveText([
    "Version range", "Answer", "Number of answers", "Yes/No answer",
  ]);
  await expect(menu(page).getByRole("group")).toHaveCount(3);
  await page.reload();
  await more(page).click();
  await expect(menu(page).locator("[data-filter]")).toHaveCount(10);
});

test("a chip comes with its popover and goes when nothing is set", async ({ page, api }) => {
  await filterChoices(page, api);
  await dashboard(page);
  await choose(page, "Status");
  await expect(chips(page)).toHaveText(["Status", "More filters"]);
  await expect(popover(page, "Status")).toBeVisible();
  await popover(page, "Status").getByText("Draft", { exact: true }).click();
  await expect(popover(page, "Status").getByRole("radio", { name: "Draft" })).toBeChecked();
  await page.getByRole("button", { name: "Cancel", exact: true }).click();
  await expect(chips(page)).toHaveText(["More filters"]);
  await expect(more(page)).toBeFocused();
  await choose(page, "Status");
  // A press elsewhere on the page does the same.
  await page.mouse.click(700, 900);
  await expect(popover(page, "Status")).toBeHidden();
  await expect(chips(page)).toHaveText(["More filters"]);
  await expect(page).not.toHaveURL(/publication_status/);
});

/** What is done in each filter's popover, what its chip then says, and what the listing asks for. */
const filters = {
  Owner: {
    async set(page, dialog) {
      await dialog.getByText("Me", { exact: true }).click();
      await dialog.getByRole("combobox", { name: "Add a user by name" }).fill("sam");
      await dialog.getByRole("option", { name: "Sam Curator" }).click();
      await expect(dialog.getByRole("checkbox")).toHaveCount(2);
      await dialog.getByRole("checkbox", { name: "Sam Curator" }).uncheck();
    },
    chip: "Owner: Me",
    asks: { owned_by: "me" },
  },
  Created: {
    set: (page, dialog) => dialog.getByRole("button", { name: "Last 30 days" }).click(),
    chip: "Created: Last 30 days",
    asks: { created_after: "2025-12-05T00:00:00.000Z", created_before: "2026-01-04T00:00:00.000Z" },
  },
  Category: {
    async set(page, dialog) {
      const tree = dialog.getByRole("tree", { name: "Category" });
      await tree.getByText("Archive", { exact: true }).click();
      await expect(tree.getByRole("treeitem", { name: "Archive" })).toHaveAttribute("aria-selected", "true");
    },
    chip: "Category: Archive",
    asks: { category_id: "https://repo.example.org/categories/archive" },
  },
  Status: {
    set: (page, dialog) => dialog.getByRole("radio", { name: "Published" }).check(),
    chip: "Published",
    asks: { publication_status: "bibo:published" },
  },
  Folder: {
    set: (page, dialog) => dialog.getByRole("treeitem", { name: "Studies" }).click(),
    chip: "Folder: Studies",
    asks: { folder_id: "studies" },
  },
  "Created by": {
    set: (page, dialog) => dialog.getByRole("checkbox", { name: "Me" }).check(),
    chip: "Created by: Me",
    asks: { created_by: "me" },
  },
  "Version range": {
    async set(page, dialog) {
      await dialog.getByRole("textbox", { name: "From" }).fill("2.0");
      await dialog.getByRole("textbox", { name: "To" }).fill("3");
    },
    chip: "Version 2.0 to 3",
    asks: { min_version: "2.0", max_version: "3" },
  },
  OpenView: {
    set: (page, dialog) => dialog.getByRole("radio", { name: "Enabled", exact: true }).check(),
    chip: "OpenView enabled",
    asks: { is_open: "true" },
  },
  "Search in": {
    set: (page, dialog) => dialog.getByRole("checkbox", { name: "Name" }).check(),
    chip: "Search in: Name",
    asks: { q_fields: "name" },
  },
  Answer: {
    async set(page, dialog) {
      await dialog.getByRole("textbox").fill('5" nail');
      await page.keyboard.press("Enter");
      await dialog.getByRole("textbox").fill("Male");
      await dialog.getByRole("radio", { name: "Any of them" }).check();
      await dialog.getByRole("checkbox", { name: "Whole answer only" }).check();
    },
    chip: 'Answer: 5" nail or Male',
    asks: { q: '([pv]="5\\" nail" OR [pv]="Male")' },
  },
  "Number of answers": {
    set: (page, dialog) => dialog.getByRole("textbox", { name: "At most" }).fill("4"),
    chip: "Up to 4 answers",
    asks: { max_values: "4" },
  },
  Vocabulary: {
    async set(page, dialog) {
      await dialog.getByRole("textbox", { name: "Find a vocabulary" }).fill("loi");
      await expect(dialog.getByRole("checkbox")).toHaveCount(1);
      await dialog.getByRole("checkbox", { name: "LOINC" }).check();
    },
    chip: "Vocabulary: LOINC",
    asks: { term_source: "LOINC" },
  },
  Datatype: {
    set: (page, dialog) => dialog.getByRole("checkbox", { name: "Controlled term" }).check(),
    chip: "Datatype: Controlled term",
    asks: { datatype: "iri" },
  },
  Source: {
    set: (page, dialog) => dialog.getByRole("checkbox", { name: "FHIR" }).check(),
    chip: "Source: FHIR",
    asks: { source_system: "fhir" },
  },
  "Rule kind": {
    async set(page, dialog) {
      await expect(dialog.getByRole("checkbox")).toHaveCount(5);
      await dialog.getByRole("checkbox", { name: "Listed terms" }).check();
    },
    chip: "Rule: Listed terms",
    asks: { rule_kind: "enumerated" },
  },
  Template: {
    async set(page, dialog) {
      await dialog.getByRole("textbox", { name: "Find a template" }).fill("clin");
      await dialog.getByRole("radio", { name: /^Clinical Study/ }).check();
    },
    chip: "Template: Clinical Study",
    asks: { is_based_on: "study" },
  },
  "Field value": {
    async set(page, dialog) {
      await dialog.getByRole("textbox", { name: "Field name" }).fill("disease");
      await dialog.getByRole("textbox", { name: "Value" }).fill("CRC");
    },
    chip: "Field disease: CRC",
    asks: { q: '"disease":"CRC"' },
  },
};
for (const [filter, { set, chip, asks }] of Object.entries(filters))
  test(`${filter} is set, sent, restored, opened again and cleared`, async ({ page, api }) => {
    const listings = await filterChoices(page, api);
    await dashboard(page);
    await choose(page, filter);
    const dialog = popover(page, filter);
    await expect(dialog).toBeVisible();
    await set(page, dialog);
    await apply(page).click();
    const folder = filter === "Folder";
    await expect(chips(page)).toHaveText([...(folder ? [] : ["Folder: Home"]), chip, "More filters"]);
    const button = chips(page).nth(folder ? 0 : 1);
    await expect(button).toBeFocused();
    expect(listings.at(-1).pathname).toBe("/api/resource/search");
    const expected = { ...(folder ? {} : { folder_id: "home" }), ...asks };
    expect(asked(listings)).toEqual(expected);
    await page.reload();
    await expect(button).toHaveText(chip);
    await expect.poll(() => listings.at(-1).pathname).toBe("/api/resource/search");
    await button.click();
    await expect(dialog).toBeVisible();
    // Focus lands on a control of the popover, and Escape gives it back to the chip.
    await expect.poll(() => dialog.evaluate((node) => node !== document.activeElement && node.contains(document.activeElement))).toBe(true);
    await page.keyboard.press("Escape");
    await expect(button).toBeFocused();
    await expect(button).toHaveText(chip);
    await page.getByRole("button", { name: `Clear ${filter.toLowerCase()} filter`, exact: true }).or(
      page.getByRole("button", { name: `Clear ${filter} filter`, exact: true })).click();
    await expect(chips(page)).toHaveText(["More filters"]);
    await expect.poll(() => listings.at(-1).pathname).toBe("/api/resource/folders/home/contents");
    await expect(page.getByRole("button", { name: "Clear filters", exact: true })).toBeHidden();
  });

test("Yes/No answer opens Template first, and goes with it", async ({ page, api }) => {
  const listings = await filterChoices(page, api);
  await dashboard(page);
  await choose(page, "Yes/No answer");
  await expect(popover(page, "Template")).toBeVisible();
  await popover(page, "Template").getByText("Clinical Study").click();
  await apply(page).click();
  const dialog = popover(page, "Yes/No answer");
  await expect(dialog.getByText("Yes/No fields of Clinical Study")).toBeVisible();
  await expect(chips(page)).toHaveText(["Folder: Home", "Template: Clinical Study", "Yes/No answer", "More filters"]);
  const frozen = dialog.getByRole("combobox", { name: "Samples › Frozen" });
  await expect(frozen).toBeFocused();
  await expect(frozen.getByRole("option")).toHaveText(["Any", "Yes", "No", "Answered", "Not answered"]);
  await frozen.selectOption("Yes");
  await dialog.getByRole("combobox", { name: "Samples › Consent" }).selectOption("Answered");
  await apply(page).click();
  await expect(chips(page)).toHaveText([
    "Folder: Home", "Template: Clinical Study", "Frozen: Yes, Consent: Answered", "More filters",
  ]);
  const query = listings.at(-1).searchParams;
  expect(query.getAll("boolean_path")).toEqual(["/Samples/Frozen", "/Samples/Consent"]);
  expect(query.getAll("boolean_answer")).toEqual(["true", "answered"]);
  await page.reload();
  await expect(chips(page).nth(2)).toHaveText("Frozen: Yes, Consent: Answered");
  await page.getByRole("button", { name: "Clear template filter", exact: true }).click();
  await expect(chips(page)).toHaveText(["More filters"]);
  await expect.poll(() => listings.at(-1).pathname).toBe("/api/resource/folders/home/contents");
});

test("rows that cannot be set say why, and take no press", async ({ page, api }) => {
  await filterChoices(page, api);
  await page.goto("/dashboard?view=list&is_based_on=study");
  await more(page).click();
  await menu(page).getByRole("button", { name: "Show all 18 filters" }).click();
  const off = menu(page).locator('[data-filter][aria-disabled="true"]');
  await expect(off.locator(".name")).toHaveText([
    "Status", "Version range", "Number of answers", "Vocabulary", "Datatype", "Source", "Rule kind",
  ]);
  for (const reason of await off.locator(".reason").all()) await expect(reason).toHaveText("Not with Template");
  await off.first().click({ force: true });
  await expect(menu(page)).toBeVisible();
  await page.goto("/dashboard?view=list&publication_status=draft");
  await more(page).click();
  await expect(menu(page).locator('[data-filter="template"]')).toHaveAttribute("aria-disabled", "true");
  await expect(menu(page).locator('[data-filter="template"] .reason')).toHaveText("Not with Status");
  await page.goto("/dashboard?viewMode=view-special-folders&view=list");
  await more(page).click();
  await expect(menu(page).locator('[data-filter]:not([aria-disabled])')).toHaveText(["Category", "Status", "Answer", "Field value"]);
});

test("filters stand in the order they were set, join the words typed, and clear together", async ({ page, api }) => {
  const listings = await filterChoices(page, api);
  await page.goto("/dashboard?view=list&search=gender OR sex");
  await choose(page, "Status");
  await popover(page, "Status").getByRole("radio", { name: "Draft" }).check();
  await apply(page).click();
  await choose(page, "Answer");
  await expect(popover(page, "Answer").getByRole("textbox")).toBeFocused();
  await page.keyboard.type("Female");
  await page.keyboard.press("Enter");
  await page.keyboard.press("Enter");
  await expect(chips(page)).toHaveText(["Draft", "Answer: Female", "More filters"]);
  await expect.poll(() => asked(listings)).toEqual({
    q: '(gender OR sex) AND [pv]"Female"', publication_status: "bibo:draft",
  });
  await expect(page.getByRole("textbox", { name: "Search workspace" })).toHaveValue("gender OR sex");
  await page.goBack();
  await expect(chips(page)).toHaveText(["Draft", "More filters"]);
  await page.goForward();
  await expect(chips(page)).toHaveText(["Draft", "Answer: Female", "More filters"]);
  await page.getByRole("button", { name: "Clear filters", exact: true }).click();
  await expect(chips(page)).toHaveText(["More filters"]);
  await expect.poll(() => asked(listings)).toEqual({ q: "gender OR sex" });
});

test("a filter set inside a folder names it, until the folder or the last filter is cleared", async ({ page, api }) => {
  const listings = await filterChoices(page, api);
  await page.goto("/dashboard?view=list&folderId=studies&owned_by=me");
  await expect(chips(page)).toHaveText(["Folder: Studies", "Owner: Me", "More filters"]);
  await expect.poll(() => asked(listings)).toEqual({ folder_id: "studies", owned_by: "me" });
  await page.getByRole("button", { name: "Clear folder filter", exact: true }).click();
  await expect(chips(page)).toHaveText(["Owner: Me", "More filters"]);
  await expect.poll(() => asked(listings)).toEqual({ owned_by: "me" });
  await page.getByRole("button", { name: "Clear owner filter", exact: true }).click();
  await expect(chips(page)).toHaveText(["More filters"]);
  await expect.poll(() => listings.at(-1).pathname).toBe("/api/resource/folders/studies/contents");
});

test("the Folder chip keeps its place when words are typed and when another folder is chosen", async ({ page, api }) => {
  const listings = await filterChoices(page, api);
  await page.goto("/dashboard?view=list&folderId=studies&owned_by=me&publication_status=draft");
  const set = ["Folder: Studies", "Owner: Me", "Draft", "More filters"];
  await expect(chips(page)).toHaveText(set);
  const box = page.getByRole("textbox", { name: "Search workspace" });
  await box.fill("gender");
  await page.keyboard.press("Enter");
  await expect.poll(() => asked(listings).q).toBe("gender");
  await expect(chips(page)).toHaveText(set);
  await page.reload();
  await expect(chips(page)).toHaveText(set);
  await box.fill("");
  await page.keyboard.press("Enter");
  await expect.poll(() => asked(listings).q).toBeUndefined();
  await expect(chips(page)).toHaveText(set);
  await chips(page).first().click();
  await popover(page, "Folder").getByRole("treeitem", { name: "Archive" }).click();
  await apply(page).click();
  await expect.poll(() => asked(listings).folder_id).toBe("archive");
  await expect(chips(page)).toHaveText(["Folder: Archive", ...set.slice(1)]);
});

test("phone search puts date and actions below the full-width title and keeps the toggle visible", async ({ page, api }) => {
  await filterChoices(page, api);
  await page.setViewportSize({ width: 320, height: 640 });
  await page.goto("/dashboard?view=list&owned_by=me");
  const row = page.locator("tr.explorer-item").first();
  await expect(row).toBeVisible();
  const [title, date, actions] = await row.evaluate((item) => {
    const cells = [...item.cells].map((cell) => cell.getBoundingClientRect());
    return [cells[0].width / item.getBoundingClientRect().width, cells[1].top - cells[0].bottom, cells[3].top - cells[0].bottom];
  });
  expect(title).toBeGreaterThan(0.95);
  expect(date).toBeGreaterThanOrEqual(0);
  expect(actions).toBeGreaterThanOrEqual(0);
  await more(page).focus();
  await page.keyboard.press("Enter");
  await expect(menu(page).getByRole("textbox")).toBeFocused();
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("End");
  for (const name of ["Show fewer", "Show all 18 filters"]) {
    await page.keyboard.press("Enter");
    const toggle = menu(page).getByRole("button", { name, exact: true });
    await expect(toggle).toBeFocused();
    await expect(toggle).toBeInViewport({ ratio: 1 });
  }
});

test("a fresh link resolves Owner and Created by with no visible resources", async ({ page, api }) => {
  const owner = "f41d7e08-6297-493d-9a60-787268075e33";
  const creator = "0e97ec85-77a9-434c-8549-33f9eae22608";
  const requests = [];
  page.on("request", (request) => {
    const path = new URL(request.url()).pathname;
    if (path.startsWith("/api/resource/users")) requests.push(path);
  });
  api.emptyFolder = true;
  for (const [id, name] of [[owner, "Ann Author"], [creator, "Bob Curator"]]) {
    // The browser fixture uses bare user IDs, including the signed-in user's ID.
    await page.route(`**/api/resource/users/${id}/display-name`, (route) =>
      route.fulfill({ json: { "@id": id, "schema:name": name } }));
  }
  await page.goto(`/dashboard?view=list&owned_by=${owner}&created_by=${creator}`);
  await expect(chips(page)).toHaveText(["Folder: Home", "Owner: Ann Author", "Created by: Bob Curator", "More filters"]);
  expect(requests.sort()).toEqual([owner, creator].sort().map((id) => `/api/resource/users/${id}/display-name`));
});

const curators = ["Ann", "Ben", "Cam", "Dan", "Eve"].map(firstName => ({
  "@id": firstName,
  firstName,
  lastName: "Curator",
}));

for (const [language, width, height] of [["en", 360, 180], ["hu", 360, 180], ["hu", 320, 256]]) {
  test(`the people picker keeps typing and the active result visible at ${width} by ${height} in ${language}`, async ({ page, api }) => {
    if (language === "hu") {
      await page.addInitScript(() => Object.defineProperty(navigator, "languages", { get: () => ["hu-HU"] }));
    }
    await page.setViewportSize({ width, height });
    api.users = curators;
    await filterChoices(page, api);
    await page.goto("/dashboard?view=list");
    await page.locator('[data-chip="more"] button').click();
    await page.locator('[data-filter="owner"]').click();
    const dialog = page.getByRole("dialog");
    const input = dialog.getByRole("combobox");
    await expect(dialog.getByRole("checkbox")).toBeFocused();
    await page.keyboard.press("Tab");
    await expect(input).toBeFocused();
    await page.keyboard.type("Curator");
    const active = dialog.getByRole("option", { selected: true });
    const visibleMatch = async name => {
      await expect(active).toHaveText(name + " Curator");
      await expect(input).toBeInViewport({ ratio: 0.99 });
      await expect(active).toBeInViewport({ ratio: 0.99 });
    };
    await visibleMatch("Ann");
    for (const name of ["Ben", "Cam", "Dan"]) {
      await page.keyboard.press("ArrowDown");
      await visibleMatch(name);
    }
    await page.keyboard.press("Backspace");
    await visibleMatch("Ann");
    await page.keyboard.press("Enter");
    await expect(dialog.getByRole("checkbox", { name: "Ann Curator" })).toBeChecked();
    await expect(input).toBeFocused();
    await expect(input).toBeInViewport({ ratio: 0.99 });
  });
}

test("the fifth person receives focus when the search field disables", async ({ page, api }) => {
  api.users = curators;
  await filterChoices(page, api);
  await dashboard(page);
  await choose(page, "Created by");
  const dialog = popover(page, "Created by");
  const input = dialog.getByRole("combobox");
  const person = name => dialog.getByRole("checkbox", { name, exact: true });
  await person("Me").check();
  for (const firstName of ["Ann", "Ben", "Cam", "Dan"]) {
    await input.fill(firstName);
    await expect(dialog.getByRole("option")).toHaveText(firstName + " Curator");
    await page.keyboard.press("Enter");
    await expect(person(firstName + " Curator")).toBeChecked();
  }
  await expect(input).toBeDisabled();
  await expect(person("Dan Curator")).toBeFocused();
  await page.keyboard.press("Space");
  await expect(input).toBeEnabled();
  await input.fill("Eve");
  await dialog.getByRole("option", { name: "Eve Curator" }).click();
  await expect(person("Eve Curator")).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(more(page)).toBeFocused();
});

test("a name with an unchecked row can be selected above the input", async ({ page, api }) => {
  await filterChoices(page, api);
  await dashboard(page);
  await choose(page, "Owner");
  const dialog = popover(page, "Owner");
  const input = dialog.getByRole("combobox");
  const sam = dialog.getByRole("checkbox", { name: "Sam Curator" });
  await input.fill("Sam");
  await dialog.getByRole("option", { name: "Sam Curator" }).click();
  await sam.uncheck();
  await input.fill("Sam Curator");
  await expect(dialog).toContainText("Select the user above.");
  await sam.check();
  await expect(sam).toBeChecked();
});

test("a person without a verified name has a fallback, and the list of every user is not read", async ({ page, api }) => {
  await filterChoices(page, api);
  await page.route("**/api/resource/users/f41d7e08-6297-493d-9a60-787268075e33/display-name",
    (route) => route.fulfill({ status: 204 }));
  const directory = [];
  page.on("request", (request) => {
    const url = new URL(request.url());
    if (url.pathname.endsWith("/users") && !url.searchParams.get("q")) directory.push(url.href);
  });
  await page.goto("/dashboard?view=list&owned_by=f41d7e08-6297-493d-9a60-787268075e33");
  await expect(chips(page)).toHaveText(["Folder: Home", "Owner: Name unavailable", "More filters"]);
  expect(directory).toEqual([]);
});

/** Whether a popover shows all it holds, or is as tall as a popover may be, and stands in the window under its chip. */
const roomy = (page, opener) => page.getByRole("dialog").evaluate((dialog, opener) => {
  const box = dialog.getBoundingClientRect();
  const chip = document.querySelector(`[data-chip="${opener}"]`).getBoundingClientRect();
  const hidden = [...dialog.querySelectorAll("*")].some((part) =>
    /auto|scroll/.test(getComputedStyle(part).overflowY) && part.scrollHeight > part.clientHeight + 1);
  // Fitted again, as it is whenever its choices change, it stays as it is.
  const length = document.documentElement.scrollHeight;
  for (let i = 0; i < 3; i++) dispatchEvent(new Event("resize"));
  const again = dialog.getBoundingClientRect();
  return {
    settled: Math.abs(again.top - box.top) < 1 && Math.abs(again.height - box.height) < 1 &&
      document.documentElement.scrollHeight === length,
    whole: !hidden || box.height >= Math.min(0.7 * innerHeight, innerHeight - (box.top - chip.top) - 16) - 1,
    inside: box.bottom <= innerHeight, chip: chip.top >= 0 && chip.bottom <= box.top,
  };
}, opener);
const standing = (page, name) => page.getByRole("group", { name: "Resource filters" }).getByRole("button", { name, exact: true });
const fits = { settled: true, whole: true, inside: true, chip: true };
// A phone, and a laptop's window at 200% zoom.
for (const [width, height] of [[375, 667], [720, 450]])
  test(`a popover opened low in a ${width} by ${height} window has the room it needs`, async ({ page, api }) => {
    await page.setViewportSize({ width, height });
    await filterChoices(page, api);
    const all = Array.from({ length: 50 }, (_, i) => ({ "@id": "template-" + i, resourceType: "template", "schema:name": "Template " + i }));
    let answer;
    const answered = new Promise((resolve) => (answer = resolve));
    await page.route(/\/search\?resource_types=template/, async (route) => {
      await answered;
      await route.fulfill({ json: { resources: all, totalCount: 90 } });
    });
    const start = async () => {
      await dashboard(page);
      expect(await page.evaluate(() => scrollY)).toBe(0);
    };
    for (const [name, opener] of [["Type", "type"], ["Last modified", "date"], ["More filters", "more"]]) {
      await start();
      await standing(page, name).click();
      await expect.poll(() => roomy(page, opener), name).toEqual(fits);
    }
    // Typing leaves fewer choices, and the box typed in stays where it is.
    const find = menu(page).getByRole("textbox", { name: "Find a filter" });
    const before = await find.boundingBox();
    await find.fill("owner");
    await expect(menu(page).locator("[data-filter]")).toHaveCount(1);
    await expect.poll(() => roomy(page, "more"), "one filter").toEqual(fits);
    expect(await find.boundingBox()).toEqual(before);
    await find.fill("");
    await menu(page).getByRole("button", { name: "Show all 18 filters" }).click();
    await expect.poll(() => roomy(page, "more"), "every filter").toEqual(fits);
    await start();
    await choose(page, "Version range");
    await expect.poll(() => roomy(page, "versions")).toEqual(fits);
    await expect(popover(page, "Version range").getByRole("textbox", { name: "From" })).toBeFocused();
    await page.keyboard.type("2.x");
    await page.keyboard.press("Enter");
    await expect(popover(page, "Version range").getByRole("alert")).toBeInViewport({ ratio: 1 });
    await expect.poll(() => roomy(page, "versions"), "with its problem").toEqual(fits);
    // The choices a search brings need more room than the popover opened with.
    await start();
    await choose(page, "Template");
    await expect(popover(page, "Template").getByText("Loading…")).toBeVisible();
    answer();
    await expect(popover(page, "Template").getByRole("radio")).toHaveCount(50);
    await expect.poll(() => roomy(page, "template"), "with its choices").toEqual(fits);
    await expect(apply(page)).toBeInViewport({ ratio: 1 });
    // Turned on its side, the window leaves it half its height or more, so the page stays where it is.
    await page.setViewportSize({ width: height, height: width });
    await expect.poll(() => roomy(page, "template"), "turned").toMatchObject({ settled: true, inside: true, chip: true });
    expect((await popover(page, "Template").boundingBox()).height).toBeGreaterThanOrEqual(width / 2);
    await expect(apply(page)).toBeInViewport({ ratio: 1 });
  });
// The menu is taller than most popovers, and the page may have grown for it.
for (const [width, height] of [[375, 667], [720, 450]])
  test(`a filter chosen from the menu leaves no blank room under the page in a ${width} by ${height} window`, async ({ page, api }) => {
    await page.setViewportSize({ width, height });
    await filterChoices(page, api);
    for (const filter of ["Status", "Owner", "Version range", "Category"]) {
      await dashboard(page);
      await choose(page, filter);
      await expect.poll(() => page.evaluate(() => document.querySelector("[role=dialog]").contains(document.activeElement))).toBe(true);
      // The page is as long as it is without the popover, or as the popover and the space below it reach.
      const length = () => page.evaluate(() => {
        const root = document.documentElement, dialog = document.querySelector("[role=dialog]"), anchor = dialog.parentElement;
        const long = root.scrollHeight, reach = dialog.getBoundingClientRect().bottom + scrollY + 8;
        anchor.style.display = "none";
        const without = root.scrollHeight;
        anchor.style.display = "";
        return Math.max(0, Math.round(long - Math.max(without, reach)));
      });
      await expect.poll(length, `blank room under ${filter}`).toBe(0);
      await expect(apply(page)).toBeInViewport({ ratio: 1 });
    }
  });
test("where half the window or more lies below a chip, opening its popover does not move the page", async ({ page, api }) => {
  await filterChoices(page, api);
  for (const [width, height] of [[1440, 1000], [1440, 800], [768, 667]]) {
    await page.setViewportSize({ width, height });
    await dashboard(page);
    for (const name of ["Type", "Last modified", "More filters"]) {
      await standing(page, name).click();
      await expect(page.getByRole("dialog")).toBeVisible();
      await expect.poll(() => page.evaluate(() => document.querySelector("[role=dialog]").contains(document.activeElement))).toBe(true);
      expect(await page.evaluate(() => scrollY), `${name} at ${width} by ${height}`).toBe(0);
      await page.keyboard.press("Escape");
    }
  }
});

test("the menu and a popover work from the keyboard alone", async ({ page, api }) => {
  await filterChoices(page, api);
  await dashboard(page);
  await more(page).focus();
  await page.keyboard.press("Enter");
  await expect.poll(() => focusedControl(page)).toBe('textbox "Find a filter"');
  await page.keyboard.press("ArrowDown");
  await expect.poll(() => focusedControl(page)).toBe('button "Created"');
  await page.keyboard.press("End");
  await expect.poll(() => focusedControl(page)).toBe('button "Show all 18 filters"');
  await page.keyboard.press("Enter");
  await expect.poll(() => focusedControl(page)).toBe('button "Show fewer"');
  // Tab stays in the menu, as it does in every filter's popover.
  await page.keyboard.press("Tab");
  await expect.poll(() => focusedControl(page)).toBe('textbox "Find a filter"');
  await page.keyboard.type("cat");
  await page.keyboard.press("Enter");
  await expect.poll(() => focusedControl(page)).toBe('textbox "Find a category"');
  await page.keyboard.press("Tab");
  await expect.poll(() => focusedControl(page)).toBe('treeitem "Archive"');
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("ArrowRight");
  await expect(page.getByRole("treeitem", { name: "Biology" })).toHaveAttribute("aria-expanded", "true");
  await page.keyboard.press("ArrowDown");
  await expect.poll(() => focusedControl(page)).toBe('treeitem "Assays"');
  await page.keyboard.press("Space");
  await page.keyboard.press("Tab");
  await expect.poll(() => focusedControl(page)).toBe('button "Clear all"');
  await page.keyboard.press("Tab");
  await page.keyboard.press("Tab");
  await page.keyboard.press("Enter");
  await expect(chips(page)).toHaveText(["Folder: Home", "Category: Assays", "More filters"]);
  await expect.poll(() => focusedControl(page)).toBe('button "Category: Assays (category filter)"');
});

test("a bound the server would refuse says so and cannot be applied", async ({ page, api }) => {
  await filterChoices(page, api);
  await dashboard(page);
  await choose(page, "Version range");
  const alert = popover(page, "Version range").getByRole("alert");
  await expect(popover(page, "Version range").getByRole("textbox", { name: "From" })).toBeFocused();
  await page.keyboard.type("2.x");
  await expect(alert).toHaveCount(0);
  await expect(apply(page)).toBeDisabled();
  await page.keyboard.press("Enter");
  await expect(alert).toHaveText("Write a version as 2, 2.1 or 2.1.0.");
  const from = page.getByRole("textbox", { name: "From" }), to = page.getByRole("textbox", { name: "To" });
  const plain = await to.evaluate((box) => getComputedStyle(box).borderColor);
  await expect(from).not.toHaveCSS("border-color", plain);
  await from.fill("3");
  await to.fill("2");
  await expect(alert).toHaveText("To must be the same as From or later.");
  for (const box of [from, to]) await expect(box).not.toHaveCSS("border-color", plain);
  await page.getByRole("textbox", { name: "To" }).fill("3.1");
  await expect(apply(page)).toBeEnabled();
});

const five = "publication_status=draft&owned_by=me&answer=Female|Male&term_source=LOINC&answer_count=-4";
test("chips wrap within the width the view switch leaves, and it keeps its place", async ({ page, api }) => {
  await filterChoices(page, api);
  // Where each control stands from the toolbar's top left corner.
  const boxes = (selector) => page.locator(".explorer-toolbar").evaluate((bar, selector) => {
    const from = bar.getBoundingClientRect();
    return [...bar.querySelectorAll(selector)].map((node) => node.getBoundingClientRect()).map((box) => ({
      x: box.left - from.left, right: box.right - from.left, y: box.top - from.top, bottom: box.bottom - from.top,
      width: box.width, pane: from.width,
    }));
  }, selector);
  const settled = async (address, width, panels) => {
    await page.setViewportSize({ width, height: 900 });
    await page.goto(address);
    await expect(page.locator(".table-scroll")).toHaveAttribute("aria-busy", "false");
    const information = page.locator('[aria-controls="workspace-information"]');
    if ((await information.getAttribute("aria-expanded") === "true") !== panels) await information.click();
    await expect(information).toHaveAttribute("aria-expanded", String(panels));
  };
  for (const [width, panels] of [[1440, true], [1280, true], [1024, false], [768, false], [768, true], [600, false], [375, false]]) {
    const label = `at ${width} px${panels ? " with the information panel open" : ""}`;
    await settled("/dashboard?view=list", width, panels);
    const [before] = await boxes(".explorer-view-controls");
    const [first] = await boxes('[data-chip="type"]');
    const beside = before.y < first.bottom;
    await settled("/dashboard?view=list&" + five, width, panels);
    await expect(chips(page)).toHaveCount(7);
    await expect(chips(page).nth(2)).toHaveText("Owner: Me");
    const [after] = await boxes(".explorer-view-controls");
    const row = await boxes("cedar-filter-chip, .version-filter, .filters > button");
    expect(beside, label).toBe(!(width === 375 || (width === 768 && panels)));
    if (beside) {
      expect({ right: after.right, y: after.y }, label).toEqual({ right: before.right, y: before.y });
      for (const chip of row) expect(chip.right, label).toBeLessThanOrEqual(after.x);
    } else for (const chip of row) expect(chip.bottom, label).toBeLessThanOrEqual(after.y);
    for (const chip of row) expect(chip.right, label).toBeLessThanOrEqual(chip.pane);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), label).toBe(true);
    // A popover opens under its own chip and inside the listing.
    await chips(page).nth(5).click();
    await expect(popover(page, "Number of answers")).toBeVisible();
    const [dialog] = await boxes("[role=dialog]");
    const [opener] = await boxes('[data-chip="answerCount"]');
    expect(dialog.y, label).toBeGreaterThanOrEqual(opener.bottom);
    expect(dialog.y - opener.bottom, label).toBeLessThan(16);
    expect(dialog.x, label).toBeGreaterThanOrEqual(0);
    expect(dialog.right, label).toBeLessThanOrEqual(dialog.pane);
    expect(dialog.width, label).toBeGreaterThanOrEqual(200);
  }
});

test("in Hungarian the chips, the menu and its reasons are Hungarian", async ({ page, api }) => {
  await page.addInitScript(() => Object.defineProperty(navigator, "languages", { get: () => ["hu-HU"] }));
  await filterChoices(page, api);
  await page.goto("/dashboard?view=list&publication_status=draft&answer_count=-4");
  const text = await page.locator(".filters").innerText();
  for (const english of ["Draft", "More filters", "answers", "Folder"]) expect(text).not.toContain(english);
  await page.locator('[data-chip="more"] button').click();
  await expect(page.locator('[data-filter="template"] .reason')).toBeVisible();
  const listed = await page.getByRole("dialog").innerText();
  for (const english of ["Any resource", "Owner", "Not with", "Show all"]) expect(listed).not.toContain(english);
});

for (const width of [1440, 375])
  test(`More filters at ${width}`, async ({ page, api }) => {
    await page.setViewportSize({ width, height: 1000 });
    await filterChoices(page, api);
    await dashboard(page);
    await more(page).click();
    await expect(menu(page).getByRole("textbox")).toBeFocused();
    const shot = async (name) => {
      if (comparePixels()) await expect(page).toHaveScreenshot(`${name}-${width}.png`, { fullPage: true });
    };
    await shot("more-filters");
    await menu(page).getByRole("button", { name: "Show all 18 filters" }).click();
    if (width === 375 && comparePixels()) {
      // Expansion must keep the toggle visible. Capture the bottom of the list consistently
      // even when the browser leaves a few extra pixels below the focused button.
      const fewer = menu(page).getByRole("button", { name: "Show fewer" });
      await expect(fewer).toBeFocused();
      await expect(fewer).toBeInViewport({ ratio: 1 });
      await menu(page).locator(".more-body").evaluate((body) => { body.scrollTop = body.scrollHeight; });
    }
    await shot("more-filters-all");
    await page.goto("/dashboard?view=list&" + five);
    await expect(chips(page).nth(2)).toHaveText("Owner: Me");
    await chips(page).nth(3).click();
    await expect(popover(page, "Answer")).toBeVisible();
    await expect(popover(page, "Answer").getByRole("textbox")).toBeFocused();
    await shot("more-filters-set");
  });
