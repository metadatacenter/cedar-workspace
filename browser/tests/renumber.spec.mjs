import { test, expect } from "./fixtures.mjs";
import { focusedControl } from "./focus.mjs";
import { statefulWorkspace, open, row, info, notice, choose } from "./stateful-workspace.mjs";

const publishable = { status: "draft", actions: ["publish"] };
// Study's draft follows 1.0.0. Fresh has no version before it.
const items = [
  { id: "study-2", name: "Study", series: "study", version: "2.0.0", ...publishable },
  { id: "study-1", name: "Study first edition", series: "study", version: "1.0.0", status: "published", actions: ["createDraft"] },
  { id: "fresh", name: "Fresh", version: "0.0.1", ...publishable },
];
const dialog = (page) => page.getByRole("dialog", { name: "Renumber Draft", exact: true });
const button = (page, name) => dialog(page).getByRole("button", { name, exact: true });
const part = (page, name) => dialog(page).getByRole("textbox", { name, exact: true });
const alert = (page) => dialog(page).getByRole("alert");
const menuItem = (page, name) => page.locator(".resource-menu").getByRole("button", { name, exact: true });
async function setVersion(page, version) {
  for (const [index, name] of ["Major", "Minor", "Patch"].entries())
    await part(page, name).fill(version.split(".")[index]);
}
async function ready(page) {
  await expect(dialog(page).locator("form")).toHaveAttribute("aria-busy", "false");
  await expect(button(page, "Cancel")).toBeEnabled();
}
async function renumber(page, name) {
  await choose(page, name, "Renumber Draft");
  await ready(page);
}
/** Refuse the next renumbering, and answer the ones after it. */
function refuseOnce(server, status, json) {
  server.refuse = ({ part }) => {
    if (part !== "version") return undefined;
    server.refuse = null;
    return { status, json };
  };
}

test("Renumber Draft is offered on a head draft its owner can publish, and nowhere else", async ({ page, api }) => {
  await statefulWorkspace(page, [
    ...items,
    { id: "constraint", type: "field", name: "Field draft", version: "0.2.0", ...publishable },
    { id: "older", name: "Older draft", version: "1.5.0", status: "draft", actions: [] },
    { id: "theirs", name: "Their draft", version: "1.0.0", status: "draft", owner: false, actions: [] },
    { id: "record", type: "instance", name: "Record", actions: [] },
    { id: "folder", type: "folder", name: "Folder", actions: [] },
  ].map((item) => ({ ...item, capabilities: ["readResource", "updateResource", "deleteResource"] })));
  await open(page);
  for (const [name, offered] of [
    ["Study", true], ["Fresh", true], ["Field draft", true],
    ["Study first edition", false], ["Older draft", false], ["Their draft", false], ["Record", false], ["Folder", false],
  ]) {
    const report = page.waitForResponse((response) => response.request().method() === "GET" && /\/(report|folders\/folder)$/.test(new URL(response.url()).pathname));
    await page.getByRole("button", { name: `Actions for ${name}`, exact: true }).click();
    await report;
    if (offered) await expect(menuItem(page, "Renumber Draft")).toBeEnabled();
    else {
      await expect(menuItem(page, "Delete")).toBeEnabled();
      await expect(menuItem(page, "Renumber Draft")).toHaveCount(0);
    }
    await page.keyboard.press("Escape");
  }
});

test("a draft is renumbered down as far as the version before it allows, and shows its version everywhere", async ({ page, api }) => {
  const server = await statefulWorkspace(page, items);
  await open(page);
  await renumber(page, "Study");
  await expect(part(page, "Major")).toHaveValue("2");
  // The version it has is not a change.
  await expect(alert(page)).toHaveCount(0);
  await expect(button(page, "Renumber Draft")).toBeDisabled();
  for (const refused of ["1.0.0", "0.9.0"]) {
    await setVersion(page, refused);
    await expect(alert(page)).toHaveText("Use a version later than 1.0.0.");
    await expect(part(page, "Major")).toHaveAttribute("aria-invalid", "true");
    await expect(part(page, "Major")).toHaveAccessibleDescription("Use a version later than 1.0.0.");
    await button(page, "Renumber Draft").click();
  }
  expect(server.writes()).toEqual([]);
  await setVersion(page, "1.1.0");
  await expect(alert(page)).toHaveCount(0);
  await button(page, "Renumber Draft").click();
  await expect(dialog(page)).toHaveCount(0);
  await expect(notice(page)).toHaveText("Saved.");
  expect(server.writes().map(({ method, path, body, revision, type }) => ({ method, path, body, revision, type }))).toEqual([
    { method: "PATCH", path: "/api/resource/templates/study-2/version", body: { newVersion: "1.1.0" }, revision: '"1"', type: "application/json" },
  ]);
  await expect(row(page, "Study")).toContainText("1.1.0");
  await expect(row(page, "Study")).toHaveAttribute("aria-selected", "true");
  await expect.poll(() => focusedControl(page)).toBe('button "Actions for Study"');
  await info(page).getByRole("tab", { name: "Version", exact: true }).click();
  await expect(info(page).getByRole("tabpanel")).toContainText("1.1.0");
  await expect(info(page).getByRole("tabpanel")).not.toContainText("2.0.0");
  // The history of the version before it names the draft by its new version.
  await row(page, "Study first edition").click();
  await info(page).getByRole("tab", { name: "Version", exact: true }).click();
  await expect(info(page).locator(".latest-version")).toContainText("1.1.0");
});

test("a draft with no version before it takes any version from 0.0.1, typed or pasted whole", async ({ page, api }) => {
  const server = await statefulWorkspace(page, items);
  await open(page);
  await renumber(page, "Fresh");
  await setVersion(page, "0.0.0");
  await expect(alert(page)).toHaveText("Use version 0.0.1 or later.");
  // An emptied box is no version, and letters are not taken.
  await part(page, "Patch").fill("");
  await expect(button(page, "Renumber Draft")).toBeDisabled();
  await part(page, "Patch").pressSequentially("x4");
  await expect(part(page, "Patch")).toHaveValue("4");
  // Firefox empties the clipboard of a paste a script makes, so a plain event carries the text.
  const paste = (text) => part(page, "Major").evaluate((box, value) =>
    box.dispatchEvent(Object.assign(new Event("paste", { bubbles: true, cancelable: true }), {
      clipboardData: { getData: () => value },
    })), text);
  await paste("1.2");
  await expect(part(page, "Major")).toHaveValue("0");
  await paste("3.2.1");
  await expect(part(page, "Major")).toHaveValue("3");
  await expect(part(page, "Patch")).toHaveValue("1");
  await button(page, "Renumber Draft").click();
  await expect(row(page, "Fresh")).toContainText("3.2.1");
  expect(server.writes().map(({ body }) => body)).toEqual([{ newVersion: "3.2.1" }]);
});

test("Renumber Draft works from the keyboard, and Escape closes it without asking", async ({ page, api }) => {
  const server = await statefulWorkspace(page, items);
  await open(page);
  const trigger = page.getByRole("button", { name: "Actions for Study", exact: true });
  const start = async () => {
    await trigger.focus();
    await page.keyboard.press("Enter");
    await menuItem(page, "Renumber Draft").focus();
    await page.keyboard.press("Enter");
    await ready(page);
    await expect(button(page, "Close dialog")).toBeFocused();
    await page.keyboard.press("Tab");
    await expect(part(page, "Major")).toBeFocused();
  };
  await start();
  await expect(dialog(page).getByRole("group", { name: "Version", exact: true })).toBeVisible();
  await page.keyboard.press("ArrowUp");
  await expect(part(page, "Major")).toHaveValue("3");
  await page.keyboard.press("Escape");
  await expect(dialog(page)).toHaveCount(0);
  await expect(page.locator(".confirmation-dialog")).toHaveCount(0);
  await expect(trigger).toBeFocused();
  expect(server.writes()).toEqual([]);
  await start();
  await page.keyboard.press("ArrowUp");
  await expect(button(page, "Renumber Draft")).toBeEnabled();
  await page.keyboard.press("Enter");
  await expect(row(page, "Study")).toContainText("3.0.0");
  expect(server.writes()).toHaveLength(1);
});

test("a draft changed since it was read is reloaded, and then takes the version chosen", async ({ page, api }) => {
  const server = await statefulWorkspace(page, items);
  await open(page);
  await renumber(page, "Study");
  // Someone else changes the draft while the dialog is open.
  Object.assign(server.items.get("study-2"), { revision: 7, version: "2.5.0" });
  await setVersion(page, "3.0.0");
  await button(page, "Renumber Draft").click();
  await expect(alert(page)).toHaveText("This item changed since it was read. Refresh, then try again.");
  await expect(button(page, "Renumber Draft")).toBeDisabled();
  await button(page, "Retry").click();
  await expect(alert(page)).toHaveCount(0);
  await expect(part(page, "Major")).toHaveValue("3");
  await button(page, "Renumber Draft").click();
  await expect(row(page, "Study")).toContainText("3.0.0");
  expect(server.writes().map(({ revision }) => revision)).toEqual(['"1"', '"7"']);
});

test("a draft that has gained a successor says so, and Retry finds that it can no longer be renumbered", async ({ page, api }) => {
  const server = await statefulWorkspace(page, items);
  await open(page);
  await renumber(page, "Study");
  refuseOnce(server, 409, { errorKey: "versioningOnlyOnLatest", message: "Versioning is only possible on the latest version" });
  await setVersion(page, "3.0.0");
  await button(page, "Renumber Draft").click();
  await expect(alert(page)).toHaveText("This draft was not renumbered. A newer version exists, or another change to its versions is in progress.");
  server.items.get("study-2").actions = [];
  server.items.get("study-2").capabilities = ["readResource"];
  await button(page, "Retry").click();
  await expect(alert(page)).toHaveText("The current resource permissions do not allow this operation.");
  await expect(button(page, "Renumber Draft")).toBeDisabled();
  await button(page, "Cancel").click();
  await expect(dialog(page)).toHaveCount(0);
  await expect(row(page, "Study")).toContainText("2.0.0");
  expect(server.writes()).toHaveLength(1);
});

for (const [name, status, json, text] of [
  ["a published draft", 400, { errorKey: "publishedArtifactCanNotBeChanged" }, "This version has been published and can no longer be renumbered."],
  ["another owner's draft", 403, { errorKey: "versioningOnlyByOwner" }, "Only the owner of this artifact can renumber it."],
  ["a version the server calls invalid", 400, { errorKey: "invalidInput", errorReasonKey: "invalidVersion", message: "The version is not valid" }, "The version is not valid"],
])
  test(`${name} is refused in place, with no Retry`, async ({ page, api }) => {
    const server = await statefulWorkspace(page, items);
    await open(page);
    await renumber(page, "Study");
    refuseOnce(server, status, json);
    await setVersion(page, "3.0.0");
    await button(page, "Renumber Draft").click();
    await expect(alert(page)).toHaveText(text);
    await expect(button(page, "Retry")).toHaveCount(0);
    await expect(part(page, "Major")).toHaveValue("3");
  });

test("a version not above one the person cannot see is refused beside the version, and a later one is taken", async ({ page, api }) => {
  const server = await statefulWorkspace(page, items);
  await open(page);
  await renumber(page, "Fresh");
  refuseOnce(server, 400, { errorKey: "invalidInput", errorReasonKey: "versionNotAbovePredecessor" });
  await setVersion(page, "0.4.0");
  await button(page, "Renumber Draft").click();
  const refusal = "Version 0.4.0 is not later than the published version before this draft. Use a later version.";
  await expect(alert(page)).toHaveText(refusal);
  await expect(part(page, "Minor")).toHaveAccessibleDescription(refusal);
  await expect(button(page, "Retry")).toHaveCount(0);
  await part(page, "Minor").fill("5");
  await expect(alert(page)).toHaveCount(0);
  await button(page, "Renumber Draft").click();
  await expect(row(page, "Fresh")).toContainText("0.5.0");
});
