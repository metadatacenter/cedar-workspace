import AxeBuilder from "@axe-core/playwright";
import { test, expect, dashboard, action } from "./fixtures.mjs";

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
  const state = { groups: [...groups, everyone], rosters, people: [], refuse: undefined, hold: undefined, writes: [] };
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
    const self = roster(id).find((entry) => entry.user["@id"] === me);
    if (own && request.method() === "DELETE") {
      state.rosters[id] = roster(id).filter((entry) => entry !== self);
      return route.fulfill({ status: 204 });
    }
    if (part === "administrators")
      return self
        ? answer({ administrators: roster(id).filter((entry) => entry.administrator).map(({ user }) => ({ firstName: user.firstName, lastName: user.lastName })) })
        : answer({}, 403);
    if (own) return answer({ member: Boolean(self), administrator: Boolean(self?.administrator) });
    if (part === "users") {
      if (request.method() === "PUT") {
        const people = Object.fromEntries([...roster(id).map((entry) => entry.user), alex, sam, ...state.people].map((user) => [user["@id"], user]));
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
  leave: page.getByRole("button", { name: "Leave group", exact: true }),
  runBy: page.getByRole("list", { name: "Group Administrators", exact: true }).getByRole("listitem"),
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

test("a save without an answer lets the person leave the page after ten seconds, once they say so", async ({ page, api }) => {
  await page.clock.install();
  await serve(page, [g("one", "First team"), g("two", "Second team")]);
  await page.goto("/groups?groupId=one");
  const on = parts(page);
  await expect(on.name).toHaveValue("First team");
  await page.route("**/groups/one", (route) => (isWrite(route.request()) ? undefined : route.fallback()));
  await on.name.fill("Renamed");
  await on.save.click();
  const back = page.getByRole("button", { name: "Back to Workspace" });
  await back.click();
  await page.clock.runFor(9_000);
  await expect(on.question).toHaveCount(0);
  await page.clock.runFor(1_500);
  await expect(on.question).toContainText("A change is still being saved. Leave this page and check it later?");
  await on.answer("Cancel");
  await expect(page).toHaveURL(/\/groups/);
  // Overdue by now, so the question comes at once.
  await back.click();
  await on.answer("Yes");
  await expect(page).toHaveURL(/\/dashboard/);
  await expect(on.question).toHaveCount(0);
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

test("a member sees who runs the group, and leaves it once they say so", async ({ page, api }) => {
  const dana = person("dana", "Dana", "Okafor");
  const server = await serve(page, [g("one", "First team"), g("two", "Second team")], {
    one: [member(alex), member(sam, true), member(dana, true)],
    two: [member(alex, true), member(sam)],
  });
  await page.goto("/groups?groupId=one");
  const on = parts(page);
  await expect(on.runBy).toHaveText([/Dana Okafor/, /Sam Curator/]);
  await expect(page.locator(".groups-members-section")).toContainText("They can change this group and its members.");
  await expect(page.locator(".groups-members-section")).toContainText("Only administrators of this group can view its member list.");
  expect(await violations(page)).toEqual([]);

  await on.leave.click();
  await expect(on.question).toContainText(
    "Leave group “First team”? You will lose the access it gives you to folders and artifacts. Only an administrator can add you back.",
  );
  await on.answer("Cancel");
  await expect(on.leave).toBeFocused();
  expect(server.writes).toEqual([]);

  await on.leave.press("Enter");
  await on.answer("Yes");
  await expect(page.locator(".toast")).toContainText("You left “First team”.");
  await expect(page.getByText("You are not a member of this group. You can view its name and description.")).toBeVisible();
  await expect(on.leave).toHaveCount(0);
  await expect(on.runBy).toHaveCount(0);
  await expect(on.name).toHaveValue("First team");
  await expect(on.find).toBeFocused();
  expect(server.writes).toEqual(["DELETE /one/membership/me"]);
  // Their own list no longer has it, and a refresh says the same.
  await on.find.click();
  await expect(on.options).toHaveText([/Second team/]);
  await page.reload();
  await expect(page.getByText("You are not a member of this group.")).toBeVisible();
  await expect(on.runBy).toHaveCount(0);
});

test("only a member who does not run the group is offered to leave it", async ({ page, api }) => {
  await serve(page, [g("led", "Led team"), g("joined", "Joined team"), g("other", "Other team")], {
    led: [member(alex, true), member(sam, true)], joined: [member(alex), member(sam, true)],
    other: [member(sam, true)], everyone: [member(alex), member(sam, true)],
  });
  const on = parts(page);
  for (const [id, said] of [["led", ""], ["other", "You are not a member"], ["everyone", "This built-in group"]]) {
    await page.goto("/groups?groupId=" + id);
    await expect(on.name).toBeVisible();
    if (said) await expect(page.locator(".groups-selected-message")).toContainText(said);
    await expect(on.leave).toHaveCount(0);
    await expect(on.runBy).toHaveCount(0);
  }
  await page.goto("/groups?groupId=joined&tab=delete");
  await expect(page.getByText("Only administrators of this group can delete it.")).toBeVisible();
  await expect(on.leave).toHaveCount(0);

  // Whoever gives up running a group stays a member, who can leave.
  await page.goto("/groups?groupId=led");
  await on.row("Alex Researcher").getByRole("checkbox").click();
  await on.answer("Yes");
  await expect(on.runBy).toHaveText([/Sam Curator/]);
  await expect(on.leave).toBeVisible();
});

test("selecting a non-member or non-admin group never provokes a 403 on /users", async ({ page, api }) => {
  const userRosterRequests = [];
  page.on("request", (req) => {
    if (req.method() === "GET" && /\/groups\/[^/]+\/users$/.test(req.url()))
      userRosterRequests.push(req.url());
  });
  await serve(page, [g("joined", "Joined team"), g("other", "Other team")], {
    joined: [member(alex), member(sam, true)],
    other: [member(sam, true)],
  });
  const on = parts(page);
  await page.goto("/groups?groupId=other");
  await expect(page.locator(".groups-selected-message")).toContainText("You are not a member");
  await page.goto("/groups?groupId=joined");
  await expect(on.leave).toBeVisible();
  await expect(on.runBy).toHaveText([/Sam Curator/]);
  expect(userRosterRequests).toEqual([]);
});

test("leaving that is refused or slow says so, and a server without names keeps the page as it was", async ({ page, api }) => {
  const server = await serve(page, [g("one", "First team")], { one: [member(alex), member(sam, true)] });
  await page.goto("/groups?groupId=one");
  const on = parts(page);
  server.refuse = (request) => isWrite(request) && { status: 409, json: { errorKey: "groupUsersNotUpdated", message: "An administrator gives up the role" } };
  await on.leave.click();
  await on.answer("Yes");
  await expect(on.alert).toContainText("You are now a Group Administrator, so you did not leave this group. Reload it to manage it.");
  server.rosters.one = [member(alex, true), member(sam, true)];
  server.refuse = undefined;
  await on.alert.getByRole("button", { name: "Reload group" }).click();
  await expect(on.bin).toBeVisible();
  await expect(on.leave).toHaveCount(0);

  server.rosters.one = [member(alex), member(sam, true)];
  server.refuse = (request, path) => path.endsWith("/administrators") && { status: 404 };
  await page.reload();
  await expect(on.leave).toBeVisible();
  await expect(on.alert).toHaveCount(0);
  await expect(page.getByRole("heading", { name: "Members", exact: true })).toBeVisible();
  await expect(on.runBy).toHaveCount(0);

  let release;
  server.hold = new Promise((resolve) => (release = resolve));
  await on.leave.click();
  await on.answer("Yes");
  await expect(page.locator(".groups-selected-message")).toContainText("Working…");
  await expect(on.leave).toBeDisabled();
  release();
  await expect(page.getByText("You are not a member of this group.")).toBeVisible();
});

for (const [language, width] of [["en", 1440], ["en", 320], ["hu", 390], ["hu", 320]])
  test(`the member's view fits ${width} pixels in ${language}`, async ({ page, api }) => {
    await page.setViewportSize({ width, height: 900 });
    if (language === "hu")
      await page.addInitScript(() => Object.defineProperty(navigator, "languages", { get: () => ["hu-HU"] }));
    await serve(page, [g("one", "First team")], { one: [member(alex), member(person("long", "Maximiliana Theodora", "Wolfeschlegelsteinhausenbergerdorff"), true)] });
    await page.goto("/groups?groupId=one");
    const leave = page.locator(".groups-leave"), sentence = page.locator(".groups-selected-message p");
    await expect(leave).toBeVisible();
    const [box, text, field] = await Promise.all([leave, sentence, page.locator(".groups-member-list")].map((part) => part.boundingBox()));
    // The text of the button, inside its padding, ends with the boxes or starts with the sentence it is under.
    if (box.y < text.y + text.height - 8) {
      expect(text.x + text.width).toBeLessThanOrEqual(box.x + 5);
      expect(Math.abs(box.x + box.width - 4 - (field.x + field.width))).toBeLessThanOrEqual(1);
    } else {
      expect(width).toBe(320);
      expect(Math.abs(box.x + 4 - text.x)).toBeLessThanOrEqual(1);
    }
    // The button is large enough to hit, and leaves the line as tall as its sentence.
    expect(box.height).toBeGreaterThanOrEqual(24);
    if (width === 1440)
      expect((await page.locator(".groups-selected-message").boundingBox()).height).toBeLessThanOrEqual(text.height + 1);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    expect(await page.locator(".groups-administrators .groups-member-name").evaluate((name) => name.scrollWidth <= name.clientWidth + 1)).toBe(true);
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

test("a user chosen and not added is asked about before the group is left", async ({ page, api }) => {
  const state = await serve(page, [g("one", "First team"), g("two", "Second team")]);
  state.people = api.users = [person("kim", "Kim", "Lee")];
  await page.goto("/groups?groupId=one");
  const on = parts(page);
  await on.people.fill("Lee, Kim");
  await on.options.filter({ hasText: "Kim Lee" }).click();
  const back = page.getByRole("button", { name: "Back to Workspace" });
  await back.click();
  await expect(on.question).toContainText("Leave without adding Kim Lee to “First team”?");
  await on.answer("Cancel");
  await expect(on.people).toHaveValue("Kim Lee");
  await back.click();
  await on.answer("Yes");
  await expect(page).toHaveURL(/\/dashboard/);
});

test("the next member typed while the last one is saved keeps every letter", async ({ page, api }) => {
  const state = await serve(page, [g("one", "First team")]);
  state.people = api.users = [person("kim", "Kim", "Lee"), person("zoe", "Zoe", "Annand")];
  await page.goto("/groups?groupId=one");
  const on = parts(page);
  await on.people.fill("Kim");
  await on.options.filter({ hasText: "Kim Lee" }).click();
  let release;
  state.hold = new Promise((resolve) => { release = resolve; });
  await page.getByRole("button", { name: "Add member", exact: true }).click();
  await page.keyboard.type("Zoe");
  release();
  await expect(on.row("Kim Lee")).toBeVisible();
  await expect(on.people).toHaveValue("Zoe");
  await expect(on.options).toHaveText(["Zoe Annand"]);
});

// The last eight are short windows, or a page zoomed in (including 400% zoom), with room for the notice at neither end.
for (const size of [
  { width: 1280, height: 720 }, { width: 390, height: 844 }, { width: 1280, height: 400 }, { width: 1280, height: 300 },
  { width: 720, height: 450 }, { width: 640, height: 360 }, { width: 390, height: 500 },
  { width: 320, height: 256 }, { width: 320, height: 200 }, { width: 360, height: 180 },
])
  test(`the notice of a change covers no control at ${size.width} by ${size.height}`, async ({ page, api }) => {
    await page.setViewportSize(size);
    await serve(page, [g("one", "First team")]);
    await page.goto("/groups?groupId=one");
    const on = parts(page);
    const checkNoticeClear = async () => {
      const notice = page.locator(".toast");
      await expect(notice).toContainText("Group members saved.");
      await expect(notice).toBeInViewport({ ratio: 1 });
      await expect(notice.getByRole("button")).toBeInViewport({ ratio: 1 });
      expect(await notice.evaluate((toast) => toast.scrollWidth <= toast.clientWidth + 1)).toBe(true);
      expect(await notice.evaluate((toast) => {
        const box = toast.getBoundingClientRect();
        return [...document.querySelectorAll("main button, main input, main textarea, main [tabindex='0']")]
          .filter((control) => !toast.contains(control))
          .filter((control) => {
            const { left, right, top, bottom, width } = control.getBoundingClientRect();
            return width && left < box.right && right > box.left && top < box.bottom && bottom > box.top;
          }).length;
      })).toBe(0);
    };
    await on.row("Sam Curator").getByRole("checkbox").click();
    await on.answer("Yes");
    await checkNoticeClear();
    // Removing a member must also leave every remaining control uncovered.
    if (size.width <= 360 && size.height <= 256) {
      await on.row("Sam Curator").getByRole("button").click();
      await on.answer("Yes");
      await checkNoticeClear();
    }
  });

test("a notice moves when the window changes size under it", async ({ page, api }) => {
  await page.setViewportSize({ width: 1280, height: 300 });
  await serve(page, [g("one", "First team")]);
  await page.goto("/groups?groupId=one");
  const on = parts(page);
  await on.row("Sam Curator").getByRole("checkbox").click();
  await on.answer("Yes");
  const notice = page.locator(".toast");
  const placed = () => notice.evaluate((toast) => toast.style.left !== "");
  await expect.poll(placed).toBe(true);
  await page.setViewportSize({ width: 1280, height: 900 });
  await expect.poll(placed).toBe(false);
  await expect(notice).toBeInViewport({ ratio: 1 });
  expect((await notice.boundingBox()).x).toBeGreaterThan(900);
});

test("on a phone, an administrator box takes a press anywhere in the height of its row", async ({ page, api }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await serve(page, [g("one", "First team")]);
  await page.goto("/groups?groupId=one");
  const on = parts(page);
  await on.row("Sam Curator").scrollIntoViewIfNeeded();
  const area = await on.row("Sam Curator").locator(".groups-admin-control").boundingBox();
  const box = await on.row("Sam Curator").getByRole("checkbox").boundingBox();
  expect(area.height).toBeGreaterThanOrEqual(34);
  expect(area.width).toBeGreaterThanOrEqual(34);
  // The box itself stays the size it was, in the middle of the area.
  expect(box.height).toBe(13);
  expect(Math.abs(box.y + box.height / 2 - (area.y + area.height / 2))).toBeLessThanOrEqual(1);
  await page.mouse.click(area.x + 4, area.y + 4);
  await expect(on.question).toContainText("Make an administrator: Sam Curator?");
  await on.answer("Cancel");
  await expect(on.row("Sam Curator").getByRole("checkbox")).toBeFocused();
});

test("two members with the same name show their email addresses, and nobody else does", async ({ page, api }) => {
  const kim = (id) => ({ ...person(id, "Alex", "Kim"), email: `${id}@example.org` });
  const [first, second] = [kim("kim.a"), kim("kim.b")];
  const server = await serve(page, [g("one", "First team")], {
    one: [member({ ...alex, email: "alex@example.org" }, true), member(second), member(first), member({ ...sam, email: "sam@example.org" })],
  });
  await page.goto("/groups?groupId=one");
  const on = parts(page);
  await expect(page.locator(".groups-member-name")).toHaveText([
    "Alex Kim kim.a@example.org", "Alex Kim kim.b@example.org", "Alex Researcher", "Sam Curator",
  ]);
  expect(await violations(page)).toEqual([]);
  const row = on.row("Alex Kim (kim.b@example.org)");
  await expect(row.getByRole("checkbox", { name: /Alex Kim \(kim\.b@example\.org\)/ })).toBeVisible();
  await row.getByRole("button", { name: "Remove Alex Kim (kim.b@example.org) from the group" }).click();
  await expect(on.question).toContainText("Remove Alex Kim (kim.b@example.org) from group “First team”?");
  await on.answer("Yes");
  // The one left has the name to themself again.
  await expect(page.locator(".groups-member-name")).toHaveText(["Alex Kim", "Alex Researcher", "Sam Curator"]);
  expect(server.rosters.one.map((entry) => entry.user["@id"])).toEqual([me, "kim.a", "collaborator"]);
});

test("a group that only shares the built-in group's name says so where groups are chosen", async ({ page, api }) => {
  await serve(page, [g("old", "everyone", "Made years ago"), g("one", "First team")]);
  await page.goto("/groups");
  const on = parts(page);
  await on.find.fill("everyone");
  await expect(on.options).toHaveText(["Everyone", "everyone, not the built-in group - Made years ago"]);
  await on.options.last().click();
  // Its own name is the one to edit.
  await expect(on.name).toHaveValue("everyone");
  await expect(on.save).toBeDisabled();
  await dashboard(page);
  await action(page, "Permissions");
  await page.getByRole("combobox", { name: "User or group" }).fill("everyone");
  await expect(on.options).toHaveText(["Everyone (Group)", "everyone, not the built-in group (Group)"]);
});

test("the next group's name can be typed while the first is made", async ({ page, api }) => {
  const server = await serve(page, [g("one", "First team")]);
  await page.goto("/groups?tab=create");
  const on = parts(page), field = page.locator("#new-group-name");
  let release;
  await field.pressSequentially("Reading circle");
  server.hold = new Promise((resolve) => (release = resolve));
  await expect(page.locator(".groups-create-form .groups-primary-action")).toBeEnabled();
  await field.press("Enter");
  await expect.poll(() => server.writes).toEqual(["POST "]);
  await page.keyboard.type("Night shift");
  await expect(field).toHaveValue("Night shift");
  // Enter waits for the group being made, and sends nothing twice.
  await page.keyboard.press("Enter");
  release();
  await expect(on.name).toHaveValue("Reading circle");
  await expect(field).toHaveValue("Night shift");
  await expect(field).toBeFocused();
  expect(server.writes).toEqual(["POST "]);

  // A name refused stays to be corrected, and so does one typed after it.
  server.hold = undefined;
  server.refuse = (request) => isWrite(request) && { status: 409, json: { errorKey: "groupAlreadyPresent", message: "Taken" } };
  await field.press("Enter");
  await expect(on.alert).toContainText("Night shift");
  await expect(field).toHaveValue("Night shift");
  server.hold = new Promise((resolve) => (release = resolve));
  await field.press("Enter");
  await expect.poll(() => server.writes.length).toBe(3);
  await page.keyboard.type("Day shift");
  release();
  await expect(on.alert).toContainText("Night shift");
  await expect(field).toHaveValue("Day shift");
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
