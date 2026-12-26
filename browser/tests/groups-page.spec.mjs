import AxeBuilder from "@axe-core/playwright";
import { test, expect } from "./fixtures.mjs";

// What a person meets on the Groups page: finding a group, its address, unsaved edits, the
// questions before a change, and lists longer than a few people.
// The person the fixtures sign in.
const me = "owner";
const person = (id, firstName, lastName) => ({ "@id": id, firstName, lastName });
const member = (user, administrator = false) => ({ user, administrator, member: true });
const alex = person(me, "Alex", "Researcher");
const sam = person("collaborator", "Sam", "Curator");
const g = (id, name, description = "") => ({ "@id": id, "schema:name": name, "schema:description": description });
const everyone = { ...g("everyone", "Everybody"), specialGroup: true };
const isWrite = (request) => !["GET", "OPTIONS"].includes(request.method());

/** Serve `groups`, each with its `roster`, and return them with a hold on the answers to come. */
async function serve(page, groups, rosters = {}) {
  const state = { groups: [...groups, everyone], rosters, refuse: undefined, hold: undefined, writes: [] };
  await page.route(/\/api\/group\/groups(\/|\?|$)/, async (route) => {
    const request = route.request(), path = decodeURIComponent(new URL(request.url()).pathname).slice("/api/group/groups".length);
    const answer = (json, status = 200) => route.fulfill({ status, json, headers: { ETag: '"revision"' } });
    const roster = (id) => state.rosters[id] ?? [member(alex, true), member(sam)];
    if (isWrite(request)) state.writes.push(`${request.method()} ${path}`);
    if (state.hold && (isWrite(request) || path)) await state.hold;
    const refusal = state.refuse?.(request, path);
    if (refusal) return answer(refusal.json ?? {}, refusal.status);
    if (path === "/membership/me")
      return answer({ groups: state.groups.flatMap((group) => {
        const self = roster(group["@id"]).find((entry) => entry.user["@id"] === me);
        return self ? [{ "@id": group["@id"], member: self.member, administrator: self.administrator }] : [];
      }) });
    if (!path) {
      if (request.method() === "GET") return answer({ groups: state.groups });
      const made = { ...g("made", ""), ...request.postDataJSON() };
      state.groups.push(made);
      return answer(made, 201);
    }
    const [, id, part, own] = path.split("/");
    const found = state.groups.find((group) => group["@id"] === id);
    if (!found) return answer({ message: "The group can not be found by id!", errorKey: "groupNotFound" }, 404);
    if (own) return answer({ member: roster(id).some((entry) => entry.user["@id"] === me), administrator: false });
    if (part === "users") {
      if (request.method() === "PUT") {
        const people = Object.fromEntries([...roster(id).map((entry) => entry.user), alex, sam].map((user) => [user["@id"], user]));
        state.rosters[id] = request.postDataJSON().users.map((entry) => ({ ...entry, user: people[entry.user["@id"]] }));
      } else if (!roster(id).some((entry) => entry.user["@id"] === me && entry.administrator)) return answer({}, 403);
      return answer({ users: roster(id) });
    }
    if (request.method() === "DELETE") {
      state.groups = state.groups.filter((group) => group !== found);
      return route.fulfill({ status: 204 });
    }
    if (request.method() === "PUT") Object.assign(found, request.postDataJSON());
    return answer(found);
  });
  return state;
}
const parts = (page) => ({
  tab: (name) => page.getByRole("tab", { name, exact: true }),
  find: page.locator("#group-search-picker-input"),
  findDeletable: page.locator("#delete-group-picker-input"),
  people: page.locator("#new-group-member-input"),
  options: page.locator("cedar-group-picker [role=option]"),
  none: page.locator("cedar-group-picker p.options"),
  name: page.locator("#group-name"),
  description: page.locator("#group-description"),
  save: page.locator(".groups-details-form .groups-primary-action"),
  bin: page.locator(".groups-delete-button"),
  rows: page.locator(".groups-member-row"),
  row: (name) => page.getByRole("listitem", { name, exact: true }),
  question: page.locator("dialog.confirmation-dialog"),
  alert: page.locator("main > .alert"),
  answer: (name) => page.locator("dialog.confirmation-dialog").getByRole("button", { name, exact: true }).click(),
});
const violations = async (page) =>
  (await new AxeBuilder({ page }).include("#groups-page").withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"]).analyze()).violations;

test("Enter opens the group whose name was typed, not one that mentions it", async ({ page, api }) => {
  await serve(page, [g("tanks", "Aquarium Staff", "Feeds the zebrafish core tanks"), g("core", "Zebrafish Core")]);
  await page.goto("/groups");
  const on = parts(page);
  await on.find.fill("zebrafish core");
  await expect(on.options).toHaveText(["Zebrafish Core", "Aquarium Staff - Feeds the zebrafish core tanks"]);
  await on.find.press("Enter");
  await expect(on.name).toHaveValue("Zebrafish Core");
  await on.tab("Delete group").click();
  await on.findDeletable.fill("zebrafish core");
  await on.findDeletable.press("Enter");
  await expect(on.name).toHaveValue("Zebrafish Core");
});

test("a search ignores accents and stray spaces, and says when it shows only the first matches", async ({ page, api }) => {
  await serve(page, [g("cafe", "Café Researchers"), ...Array.from({ length: 12 }, (_, i) => g(`site-${i}`, `Clinic Site ${i + 10}`))]);
  await page.goto("/groups");
  const on = parts(page);
  await on.find.fill("  cafe ");
  await expect(on.options).toHaveText(["Café Researchers"]);
  await expect(page.getByText("Only the first")).toHaveCount(0);
  await on.find.fill("clinic");
  await expect(on.options).toHaveCount(10);
  await expect(page.locator(".options .aside")).toHaveText("Only the first 10 matches are shown. Type more to narrow them.");
});

test("the empty search box lists your groups with your role, and Delete group only those you can delete", async ({ page, api }) => {
  await serve(
    page,
    [g("led", "Survey team", "Maps the coast"), g("joined", "Archive readers"), g("other", "Night shift")],
    { joined: [member(alex), member(sam, true)], other: [member(sam, true)], everyone: [member(alex), member(sam)] },
  );
  await page.goto("/groups");
  const on = parts(page);
  await expect(on.find).toBeEnabled();
  await on.find.focus();
  await expect(on.options).toHaveCount(0);
  await on.find.click();
  await expect(page.getByRole("listbox", { name: "Your groups", exact: true })).toBeVisible();
  await expect(on.options).toHaveText([/Archive readers\s*Member/, /Survey team - Maps the coast\s*Administrator/]);
  expect(await violations(page)).toEqual([]);
  await on.find.press("Escape");
  await expect(on.options).toHaveCount(0);
  await on.find.press("ArrowDown");
  await on.find.press("ArrowDown");
  await on.find.press("Enter");
  await expect(on.name).toHaveValue("Survey team");
  await expect(on.find).toBeFocused();
  await expect(on.options).toHaveCount(0);

  await on.tab("Delete group").click();
  await on.findDeletable.click();
  await expect(on.options).toHaveText([/Survey team/]);
  await on.findDeletable.fill("Archive");
  await expect(on.none).toHaveText("You can delete only groups you administer.");
});

test("the address keeps the group and the tab through a refresh, Back and a shared link", async ({ page, api }) => {
  await serve(page, [g("one", "First team"), g("two", "Second team")]);
  await page.goto("/groups?groupId=one");
  const on = parts(page);
  await expect(on.name).toHaveValue("First team");
  await on.find.fill("Second");
  await on.find.press("Enter");
  await expect(on.name).toHaveValue("Second team");
  await expect(page).toHaveURL(/groupId=two$/);
  await page.goBack();
  await expect(on.name).toHaveValue("First team");
  await on.tab("Create group").click();
  await expect(page).toHaveURL(/tab=create/);
  await page.reload();
  await expect(on.tab("Create group")).toHaveAttribute("aria-selected", "true");
  await on.tab("Manage groups").click();
  await expect(on.name).toHaveValue("First team");
  await page.goto("/groups?groupId=gone");
  await expect(on.alert).toHaveText("This group was not found. It may have been deleted.");
  await on.tab("Create group").click();
  await expect(on.alert).toHaveCount(0);
});

test("unsaved edits are dropped only once the person says so", async ({ page, api }) => {
  await serve(page, [g("one", "First team"), g("two", "Second team")]);
  await page.goto("/groups?groupId=one");
  const on = parts(page);
  await on.description.fill("Typed");
  const pick = async () => {
    await on.find.fill("Second");
    await on.find.press("Enter");
  };
  await pick();
  await expect(on.question).toContainText("Discard unsaved changes to “First team”?");
  await on.answer("Cancel");
  await expect(on.name).toHaveValue("First team");
  await expect(on.description).toHaveValue("Typed");
  await expect(page).toHaveURL(/groupId=one$/);

  // Other tabs keep the edit, so they do not ask.
  await on.tab("Delete group").click();
  await on.tab("Manage groups").click();
  await expect(on.description).toHaveValue("Typed");
  const asked = page.waitForEvent("dialog");
  const reload = page.reload().catch(() => {});
  const dialog = await asked;
  expect(dialog.type()).toBe("beforeunload");
  await dialog.accept();
  await reload;
  await expect(on.name).toHaveValue("First team");
  await expect(on.description).toHaveValue("");

  await on.description.fill("Typed again");
  await pick();
  await on.answer("Yes");
  await expect(on.name).toHaveValue("Second team");
  await page.getByRole("button", { name: "Back to Workspace" }).click();
  await expect(page).toHaveURL(/\/dashboard/);
});

test("leaving the page asks about an edit and about a new group's name", async ({ page, api }) => {
  await serve(page, [g("one", "First team")]);
  await page.goto("/groups?groupId=one");
  const on = parts(page);
  const back = page.getByRole("button", { name: "Back to Workspace" });
  await on.name.fill("Renamed");
  await back.click();
  await expect(on.question).toContainText("Discard unsaved changes to “First team”?");
  await on.answer("Cancel");
  await expect(on.name).toHaveValue("Renamed");
  await on.name.fill("First team");
  await on.tab("Create group").click();
  await page.locator("#new-group-name").fill("Half typed");
  await back.click();
  await expect(on.question).toContainText("Leave without creating “Half typed”?");
  await on.answer("Yes");
  await expect(page).toHaveURL(/\/dashboard/);
});

test("a name another group has can be corrected at once, and other refusals are worded for the page", async ({ page, api }) => {
  const server = await serve(page, [g("one", "First team"), g("two", "Second team")]);
  await page.goto("/groups?groupId=one");
  const on = parts(page);
  server.refuse = (request, path) =>
    request.method() === "PUT" && path === "/one" && request.postDataJSON()["schema:name"] === "Second team"
      ? { status: 409, json: { errorKey: "groupAlreadyPresent", message: "Group names must be unique!" } }
      : undefined;
  await on.name.fill("Second team");
  await on.save.click();
  await expect(on.alert).toHaveText("There is already a group named “Second team”.");
  await expect(on.people).toBeEnabled();
  await on.name.fill("Third team");
  await expect(on.alert).toHaveCount(0);
  await on.save.click();
  await expect(page.locator(".groups-announcement")).toHaveText("Group details saved.");

  server.refuse = (request) =>
    isWrite(request) ? { status: 403, json: { errorKey: "groupCanBeModifiedOnlyByGroupAdmin", message: "Only the administrators can update the group!" } } : undefined;
  await on.name.fill("Fourth team");
  await on.save.click();
  await expect(on.alert).toContainText("You are no longer an administrator of this group, so this change was not made.");
});

test("Save waits for a change and for a name, and says why", async ({ page, api }) => {
  await serve(page, [g("one", "First team")]);
  await page.goto("/groups?groupId=one");
  const on = parts(page);
  await expect(on.name).toHaveValue("First team");
  await expect(on.save).toBeDisabled();
  await on.name.fill("First team B");
  await expect(on.save).toBeEnabled();
  await on.name.fill("  ");
  await expect(on.save).toBeDisabled();
  await expect(on.name).toHaveAttribute("aria-invalid", "true");
  await expect(on.name).toHaveAccessibleDescription(/\S/);
  await on.name.fill("First team");
  await expect(on.save).toBeDisabled();
  await expect(on.name).not.toHaveAttribute("aria-invalid");
});

test("deleting from Manage groups says what members lose, and leaves no address behind", async ({ page, api }) => {
  const server = await serve(page, [g("one", "First team")]);
  await page.goto("/groups?groupId=one");
  const on = parts(page);
  await on.bin.click();
  await expect(on.question).toContainText(
    "Delete group “First team”? Its members will lose the access it gives them to folders and artifacts.",
  );
  await on.answer("Yes");
  await expect(on.name).toHaveCount(0);
  await expect(page).toHaveURL(/\/groups$/);
  await expect(on.find).toBeFocused();
  expect(server.writes).toEqual(["DELETE /one"]);
});

test("giving up your own role and removing yourself are asked about as your own", async ({ page, api }) => {
  await serve(page, [g("one", "First team")], { one: [member(alex, true), member(sam, true)] });
  await page.goto("/groups?groupId=one");
  const on = parts(page);
  await on.row("Alex Researcher").getByRole("checkbox").click();
  await expect(on.question).toContainText("Give up your own administrator role in “First team”?");
  await on.answer("Cancel");
  await on.row("Alex Researcher").getByRole("button").click();
  await expect(on.question).toContainText("Remove yourself from group “First team”?");
  await on.answer("Cancel");
  await on.row("Sam Curator").getByRole("button").click();
  await expect(on.question).toContainText("Remove Sam Curator from group “First team”?");
});

test("help for your own controls leaves the next member's within reach", async ({ page, api }) => {
  await serve(page, [g("one", "First team")]);
  await page.goto("/groups?groupId=one");
  const on = parts(page);
  await on.row("Alex Researcher").locator(".groups-remove-member-wrapper").hover();
  await expect(page.getByRole("tooltip")).toBeVisible();
  const bin = await on.row("Sam Curator").getByRole("button").boundingBox();
  await page.mouse.move(bin.x + bin.width / 2, bin.y + bin.height / 2, { steps: 8 });
  await page.mouse.down();
  await page.mouse.up();
  await expect(on.question).toContainText("Remove Sam Curator");
});

for (const size of [{ width: 1280, height: 720 }, { width: 390, height: 844 }])
  test(`the notice of a change covers no control at ${size.width} by ${size.height}`, async ({ page, api }) => {
    await page.setViewportSize(size);
    await serve(page, [g("one", "First team")]);
    await page.goto("/groups?groupId=one");
    const on = parts(page);
    await on.row("Sam Curator").getByRole("checkbox").click();
    await on.answer("Yes");
    const notice = page.locator(".toast");
    await expect(notice).toContainText("Group members saved.");
    expect(await notice.evaluate((toast) => {
      const box = toast.getBoundingClientRect();
      return [...document.querySelectorAll("main button, main input, main textarea")]
        .filter((control) => !toast.contains(control))
        .filter((control) => {
          const { left, right, top, bottom, width } = control.getBoundingClientRect();
          return width && left < box.right && right > box.left && top < box.bottom && bottom > box.top;
        }).length;
    })).toBe(0);
  });

test("a search for someone in the group already says so", async ({ page, api }) => {
  await serve(page, [g("one", "First team")]);
  await page.goto("/groups?groupId=one");
  const on = parts(page);
  await on.people.fill("Sam");
  await expect(on.none).toHaveText("Sam Curator is already in this group.");
});

test("a description shows all its lines, for its editor and its readers", async ({ page, api }) => {
  const lines = "Coordinates the field sites.\nMeets on Mondays.\nAsk Dana for the calendar.";
  await serve(page, [g("one", "First team", lines), g("two", "Second team", lines)], { two: [member(sam, true)] });
  for (const id of ["one", "two"]) {
    await page.goto(`/groups?groupId=${id}`);
    const { description } = parts(page);
    await expect(description).toHaveValue(lines);
    expect(await description.evaluate((area) => area.scrollHeight <= area.clientHeight + 1)).toBe(true);
  }
});

test("the only administrator's box still shows its tick", async ({ page, api }) => {
  await serve(page, [g("one", "First team")]);
  await page.goto("/groups?groupId=one");
  const box = parts(page).row("Alex Researcher").locator("input[type=checkbox]");
  await expect(box).toBeChecked();
  expect(await box.evaluate((input) => {
    const probe = document.createElement("i");
    probe.style.color = "var(--cedar-text-muted)";
    input.after(probe);
    const muted = getComputedStyle(probe).color;
    probe.remove();
    return getComputedStyle(input).backgroundColor === muted;
  })).toBe(true);
});

test("each member's name, box and bin share one line at every width", async ({ page, api }) => {
  await serve(page, [g("one", "First team")]);
  await page.goto("/groups?groupId=one");
  const { rows } = parts(page);
  await expect(rows).toHaveCount(2);
  for (const width of [390, 600, 601, 700, 768, 769]) {
    await page.setViewportSize({ width, height: 900 });
    const middles = await rows.last().evaluate((row) =>
      [".groups-member-avatar", ".groups-member-name", "input", ".groups-remove-member"].map((part) => {
        const { top, height } = row.querySelector(part).getBoundingClientRect();
        return top + height / 2;
      }));
    expect(Math.max(...middles) - Math.min(...middles), `${width} wide`).toBeLessThanOrEqual(2);
  }
});

for (const [language, width] of [["en", 320], ["hu", 390], ["hu", 320]])
  test(`the three tabs keep one row at ${width} in ${language}`, async ({ page, api }) => {
    if (language === "hu")
      await page.addInitScript(() => Object.defineProperty(navigator, "languages", { get: () => ["hu-HU"] }));
    await page.setViewportSize({ width, height: 800 });
    await serve(page, [g("one", "First team")]);
    await page.goto("/groups");
    const tabs = page.locator(".groups-tab");
    await expect(tabs).toHaveCount(3);
    const boxes = await Promise.all((await tabs.all()).map((tab) => tab.boundingBox()));
    expect(new Set(boxes.map((box) => Math.round(box.y + box.height))).size).toBe(1);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  });

test("members that fail to load are not counted as none", async ({ page, api }) => {
  const server = await serve(page, [g("one", "First team")]);
  server.refuse = (_request, path) => (path === "/one/users" ? { status: 500 } : undefined);
  await page.goto("/groups?groupId=one");
  const on = parts(page);
  await expect(on.alert).toContainText("Reload group");
  await expect(page.locator(".groups-member-count")).toHaveCount(0);
  server.refuse = undefined;
  await on.alert.getByRole("button", { name: "Reload group", exact: true }).click();
  await expect(page.locator(".groups-member-count")).toHaveText("2");
});

test("a slow save says that it is saving", async ({ page, api }) => {
  const server = await serve(page, [g("one", "First team")]);
  await page.goto("/groups?groupId=one");
  const on = parts(page);
  await expect(on.rows).toHaveCount(2);
  let release;
  server.hold = new Promise((resolve) => (release = resolve));
  await on.name.fill("Renamed team");
  await on.save.click();
  await expect(on.save).toHaveText("Saving…");
  release();
  await expect(on.save).toHaveText("Save");
  server.hold = new Promise((resolve) => (release = resolve));
  await on.row("Sam Curator").getByRole("button").click();
  await on.answer("Yes");
  await expect(page.locator(".groups-members-heading")).toContainText("Saving…");
  release();
  await expect(on.rows).toHaveCount(1);
  await expect(page.locator(".groups-members-heading")).not.toContainText("Saving…");
});

test("a long member list is in name order and can be searched, and a short one has no search", async ({ page, api }) => {
  const names = ["Uma Novak", "Inés García", "Bo Tanaka", "Mika García", "Åsa Lind", "Tom Kim", "Lee Okafor", "Jun Haddad", "Eva Novak", "Kai Kim"];
  await serve(page, [g("many", "Big team"), g("few", "Small team")], {
    many: [member(alex, true), ...names.map((name, i) => member(person(`p${i}`, ...name.split(" "))))],
  });
  await page.goto("/groups?groupId=many");
  const on = parts(page);
  await expect(on.rows).toHaveCount(11);
  const shown = await on.rows.locator(".groups-member-name").allTextContents();
  expect(shown).toEqual([...shown].sort((a, b) => a.localeCompare(b, "en")));
  const search = page.getByRole("textbox", { name: "Search members", exact: true });
  const count = page.locator(".groups-member-count");
  await expect(count).toHaveText("11");
  await search.fill(" garcia");
  await expect(on.rows.locator(".groups-member-name")).toHaveText(["Inés García", "Mika García"]);
  await expect(count).toHaveText("2 of 11");
  expect(await violations(page)).toEqual([]);
  await search.fill("nobody");
  await expect(page.locator(".groups-empty-members")).toHaveText("No matches found.");
  await search.fill("");
  await expect(on.rows).toHaveCount(11);
  await on.find.fill("Small");
  await on.find.press("Enter");
  await expect(on.rows).toHaveCount(2);
  await expect(search).toHaveCount(0);
});
