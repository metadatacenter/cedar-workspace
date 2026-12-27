import { test, expect, dashboard, action } from "./fixtures.mjs";

const owner = { "@id": "owner", firstName: "Alex", lastName: "Researcher" };
const collaborator = { "@id": "collaborator", firstName: "Sam", lastName: "Curator" };
// A deployment's directory, too long to read before a picker can be used.
const directory = [
  owner,
  collaborator,
  ...Array.from({ length: 1200 }, (_, index) => ({
    "@id": "user-" + index,
    firstName: "Person",
    lastName: String(index).padStart(4, "0"),
  })),
];
/** The searches a page sends, and any read of the users that is not one. */
function userReads(page) {
  const searches = [], others = [];
  page.on("request", (request) => {
    const url = new URL(request.url());
    if (!url.pathname.endsWith("/api/resource/users")) return;
    if (url.searchParams.has("q")) searches.push(url.searchParams.get("q"));
    else others.push(url.href);
  });
  return { searches, others };
}
const picker = (page) => page.getByRole("combobox", { name: "User or group", exact: true });

test("Permissions reads no users until a name is typed, and then finds one beyond the first page", async ({ page, api }) => {
  api.users = directory;
  const reads = userReads(page);
  await dashboard(page);
  await action(page, "Permissions");
  await expect(picker(page)).toBeEnabled();
  expect(reads).toEqual({ searches: [], others: [] });
  await picker(page).pressSequentially("person 1199");
  await page.getByRole("option", { name: "Person 1199", exact: true }).click();
  await expect(page.getByRole("button", { name: "Add", exact: true })).toBeEnabled();
  expect(reads.others).toEqual([]);
  // Typing without a pause sends one search, not one a letter.
  expect(reads.searches.length).toBeLessThan("person 1199".length);
  expect(reads.searches.at(-1)).toBe("person 1199");
});

test("Permissions says when the person searched for has a role already, and ignores stray spaces", async ({ page, api }) => {
  await dashboard(page);
  await action(page, "Permissions");
  await picker(page).fill(" Alex");
  await expect(page.locator("dialog[open] p.options")).toHaveText("Alex Researcher already has a role here.");
});

test("a page of people who have access already does not hide those after them", async ({ page, api }) => {
  const present = Array.from({ length: 60 }, (_, index) => ({
    "@id": "present-" + index, firstName: "Pat " + index, lastName: "Curator",
  }));
  api.users = [...present, { "@id": "late", firstName: "Zed", lastName: "Curator" }];
  api.permissions = {
    owner,
    userPermissions: present.map((user) => ({ user, role: "viewer" })),
    groupPermissions: [],
  };
  await dashboard(page);
  await action(page, "Permissions");
  await picker(page).fill("curator");
  await expect(page.locator('cedar-group-picker [role="option"]')).toHaveText(["Zed Curator"]);
});

test("a search under way claims nothing, a superseded one is dropped, and a failed one is reported", async ({ page, api }) => {
  api.users = directory;
  await dashboard(page);
  await action(page, "Permissions");
  const held = [];
  await page.route("**/api/resource/users?*", async (route) => {
    const text = new URL(route.request().url()).searchParams.get("q");
    if (text === "sam") return void held.push(route);
    if (text === "broken") return route.fulfill({ status: 503, json: { message: "Directory unavailable" } });
    return route.fallback();
  });
  const dialog = page.locator("dialog[open]");
  const none = dialog.locator("cedar-group-picker p");
  await picker(page).fill("sam");
  await expect.poll(() => held.length).toBe(1);
  await expect(none).toHaveCount(0);
  await picker(page).fill("person 0007");
  await expect(page.locator('cedar-group-picker [role="option"]')).toHaveText(["Person 0007"]);
  await held[0].fulfill({ json: { users: [collaborator] } }).catch(() => {});
  await expect(page.getByRole("option", { name: "Person 0007", exact: true })).toBeVisible();
  await expect(page.getByRole("option", { name: "Sam Curator", exact: true })).toHaveCount(0);

  await picker(page).fill("broken");
  await expect(dialog.getByRole("alert")).toBeVisible();
  await expect(none).toHaveCount(0);
  await expect(dialog.getByRole("table", { name: "Owner and roles" })).toBeVisible();
  await picker(page).fill("person 0008");
  await expect(dialog.getByRole("alert")).toHaveCount(0);
  await expect(page.getByRole("option", { name: "Person 0008", exact: true })).toBeVisible();
});

test("the Groups page finds a member to add by name without reading the directory", async ({ page, api }) => {
  api.users = directory;
  const reads = userReads(page);
  await page.goto("/groups");
  const find = page.getByRole("combobox", { name: "Find a group", exact: true });
  await find.fill("Research");
  await find.press("Enter");
  const member = page.getByRole("combobox", { name: "Add a member", exact: true });
  await expect(member).toBeEnabled();
  expect(reads).toEqual({ searches: [], others: [] });
  await member.fill("person 1100");
  await page.getByRole("option", { name: "Person 1100", exact: true }).click();
  await expect(member).toHaveValue("Person 1100");
  expect(reads).toEqual({ searches: ["person 1100"], others: [] });
});

test("the Categories page finds a person to give a role by name without reading the directory", async ({ page, api }) => {
  api.users = directory;
  const reads = userReads(page);
  await page.goto("/categories");
  await page.getByRole("treeitem", { name: "Biology", exact: true }).click();
  await expect(picker(page)).toBeEnabled();
  expect(reads).toEqual({ searches: [], others: [] });
  // Enter chooses the best match, even when it is pressed before the search has answered.
  await picker(page).fill("person 0700");
  await picker(page).press("Enter");
  await expect(picker(page)).toHaveValue("Person 0700");
  await expect(page.locator("cedar-category-access").getByRole("button", { name: "Add", exact: true })).toBeEnabled();
  expect(reads).toEqual({ searches: ["person 0700"], others: [] });
});

// The server sends the email address only of people whose name another match has too.
const namesakes = [
  { "@id": "kim", firstName: "Kim", lastName: "Lee", email: "kim@example.org" },
  { "@id": "klee", firstName: "Kim", lastName: "Lee", email: "klee@example.org" },
  { "@id": "leeson", firstName: "Kim", lastName: "Leeson" },
];
const labels = ["Kim Lee (kim@example.org)", "Kim Lee (klee@example.org)", "Kim Leeson"];
for (const { place, field, go } of [
  { place: "Permissions", field: "User or group", go: async (page) => { await dashboard(page); await action(page, "Permissions"); } },
  { place: "Groups", field: "Add a member", go: async (page) => {
    await page.goto("/groups");
    const find = page.getByRole("combobox", { name: "Find a group", exact: true });
    await find.fill("Research");
    await find.press("Enter");
  } },
  { place: "Categories", field: "User or group", go: async (page) => {
    await page.goto("/categories");
    await page.getByRole("treeitem", { name: "Biology", exact: true }).click();
  } },
])
  test(`people of the same name are told apart by email address in the search on ${place}`, async ({ page, api }) => {
    api.users = [...namesakes, { "@id": "zed", firstName: "Zed", lastName: "Novak" }];
    await go(page);
    const box = page.getByRole("combobox", { name: field, exact: true });
    await box.fill("kim lee");
    const options = page.locator('cedar-group-picker [role="option"]');
    await expect(options).toHaveText(labels);
    await options.nth(1).click();
    await expect(box).toHaveValue(labels[1]);
    // Someone whose name is theirs alone is shown by name.
    await box.fill("zed");
    await expect(options).toHaveText(["Zed Novak"]);
  });

test("the question about someone chosen and not added says which of two namesakes it was", async ({ page, api }) => {
  api.users = namesakes;
  await dashboard(page);
  await action(page, "Permissions");
  await picker(page).fill("kim");
  await page.getByRole("option", { name: labels[1], exact: true }).click();
  await page.getByRole("button", { name: "Done", exact: true }).click();
  await expect(page.getByRole("dialog").filter({ hasText: labels[1] }).last()).toBeVisible();
});
