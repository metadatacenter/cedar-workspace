import { expect, it, vi } from "vitest";
import { workspaceRig, resource } from "./testing/workspace-fixture";
import type { Resource } from "./resource";
import { deferred } from "../testing/deferred";
import { defined } from "../testing/defined";
import { host } from "../testing/host";
import { instance } from "../testing/instance";

for (const transition of ["destroy", "navigate", "none"])
  for (const failure of [true, false])
    it(`move ${failure ? "failure" : "success"} after ${transition} belongs only to its original view`, async () => {
      const m = await workspaceRig();
      const pending = deferred<{ moved: string[]; failed: []; target: Resource }>();
      m.move.mockReturnValue(pending.promise);
      const moving = m.host.moveItems([resource("item")], "target");
      if (transition === "destroy") m.fixture.destroy();
      if (transition === "navigate") await m.host.load();
      m.api.request.mockClear();
      failure
        ? pending.reject(new Error("Move failed"))
        : pending.resolve({ moved: ["item"], failed: [], target: resource("target", "folder") });
      await moving;
      if (transition !== "none") {
        expect(m.api.request).not.toHaveBeenCalled();
        expect(m.host.notice()).toBe("");
        expect(m.host.error()).toBe("");
        expect(m.host.movedTarget()).toBe("");
      } else {
        expect(m.host.moving()).toBe(false);
        expect(m.host.error()).toBe(failure ? "Move failed" : "");
        expect(m.host.movedTarget()).toBe(failure ? "" : "target");
      }
      if (transition !== "destroy") m.fixture.destroy();
      m.api.request.mockClear();
      await m.host.load();
      await m.host.moveItems([resource("item")], "target");
      expect(m.api.request).not.toHaveBeenCalled();
      expect(m.move).toHaveBeenCalledTimes(1);
    });

it("an item that moved is no longer cut, even after the person moved on", async () => {
  const m = await workspaceRig();
  const moved = resource("moved");
  const kept = resource("kept");
  m.host.cutItems.set([moved, kept]);
  const pending = deferred<{ moved: string[]; failed: { resource: typeof kept; message: string }[] }>();
  m.move.mockReturnValue(pending.promise);
  const moving = m.host.moveItems([moved, kept], "target");
  await m.host.load();
  pending.resolve({ moved: ["moved"], failed: [{ resource: kept, message: "Refused" }] });
  await moving;
  expect(m.host.cutItems().map((r) => r["@id"])).toEqual(["kept"]);
  m.fixture.destroy();
});

// Search results, shared items and community folders show no one folder. The Home folder they fall
// back to is not on screen, so the keyboard paste has nowhere visible to put the cut items.
for (const [listing, value] of [
  ["folderId", "home"],
  ["search", "study"],
  ["sharing", "shared-with-me"],
  ["viewMode", "view-special-folders"],
])
  it(`pastes cut items with the keyboard only into a shown folder (${listing})`, async () => {
    const m = await workspaceRig();
    const moveItems = vi.spyOn(m.host, "moveItems").mockResolvedValue();
    m.host.cutItems.set([resource("item")]);
    m.host.params.set(defined(listing, "listing name"), defined(value, "listing value"));
    const paste = new KeyboardEvent("keydown", { key: "v", ctrlKey: true, cancelable: true });
    // Opening a folder removes the link that opened it, which leaves focus on the page itself.
    Object.defineProperty(paste, "target", { value: document.body });
    m.host.explorerKeys(paste);
    await m.fixture.whenStable();
    if (listing === "folderId")
      expect(moveItems).toHaveBeenCalledExactlyOnceWith([resource("item")], "home", true);
    else expect(moveItems).not.toHaveBeenCalled();
    expect(paste.defaultPrevented).toBe(listing === "folderId");
    m.fixture.destroy();
  });

it("dims cut items and names them to a screen reader until the cut ends", async () => {
  const m = await workspaceRig();
  await vi.waitFor(() => expect(m.host.rows()).toHaveLength(1));
  const row = () =>
    instance(host(m.fixture).querySelector('[data-resource-id="item"]'), HTMLElement, "item row");
  m.fixture.detectChanges();
  expect(row().classList).not.toContain("explorer-cut");
  m.host.cutItems.set([resource("item", "template")]);
  m.fixture.detectChanges();
  expect(row().classList).toContain("explorer-cut");
  expect(defined(row().querySelector("td")?.textContent, "name cell text").replace(/\s+/g, " ")).toMatch(
    /item \(\S+\)/,
  );
  m.host.cutItems.set([]);
  m.fixture.detectChanges();
  expect(row().classList).not.toContain("explorer-cut");
  m.fixture.destroy();
});

it("cancels a cut on Escape, unless Escape closes something first", async () => {
  const m = await workspaceRig();
  const escape = (target: Element) => {
    const event = new KeyboardEvent("keydown", { key: "Escape", cancelable: true });
    Object.defineProperty(event, "target", { value: target });
    m.host.explorerKeys(event);
  };
  const menu = document.createElement("details");
  menu.append(document.createElement("summary"));
  m.host.cutItems.set([resource("item")]);
  escape(defined(menu.firstElementChild, "menu summary"));
  escape(document.createElement("input"));
  expect(m.host.cutItems()).toHaveLength(1);
  const tooltip = document.body.appendChild(document.createElement("div"));
  tooltip.setAttribute("role", "tooltip");
  escape(document.body);
  expect(m.host.cutItems()).toHaveLength(1);
  tooltip.remove();
  // The Info panel and the navigation are not the listing, whose cut Escape cancels.
  escape(document.createElement("aside"));
  expect(m.host.cutItems()).toHaveLength(1);
  escape(document.body);
  expect(m.host.cutItems()).toEqual([]);
  m.fixture.destroy();
});

it("says an item was deleted, that a change was saved, and where an item went", async () => {
  const m = await workspaceRig();
  const said = (action: string) => {
    m.host.dialog.set({ action, resource: resource("a"), folder: "home" });
    m.host.notice.set("");
    m.host.saved();
    return m.host.notice();
  };
  expect(said("delete")).toBe("Deleted.");
  expect(said("publish")).toBe("Published.");
  for (const action of ["rename", "renumber", "make-open", "make-not-open"])
    expect(said(action), action).toBe("Saved.");
  const went = (action: string, name: string, folder = resource("Reports", "folder")) => {
    m.host.dialog.set({ action, resource: resource("a"), folder: "home" });
    m.host.saved({ id: "new", name, folder });
    return m.host.notice();
  };
  expect(went("copy", "One (copy)")).toBe("Created “One (copy)” in Reports.");
  expect(went("draft", "One")).toBe("Created a draft of “One” in Reports.");
  expect(went("move", "One")).toBe("Moved “One” to Reports.");
  expect(went("move", "One", resource("home", "folder"))).toBe("Moved “One” to Home.");
  expect(went("copy", "Two", { ...resource("root", "folder"), "schema:name": "/" })).toBe("Created “Two” in All.");
  // The selection bin deletes without a dialog of the page's own, and names what it deleted.
  m.host.notice.set("");
  m.host.deleted([resource("a"), resource("b")]);
  expect(m.host.notice()).toBe("Deleted.");
  m.fixture.destroy();
});

it("takes deleted items out of the cut", async () => {
  const m = await workspaceRig();
  const cut = () => m.host.cutItems().map((r) => r["@id"]);
  m.host.cutItems.set([resource("a"), resource("b"), resource("c")]);
  m.host.dialog.set({ action: "delete", resource: resource("a"), folder: "home" });
  m.host.saved();
  expect(cut()).toEqual(["b", "c"]);
  m.host.dialog.set({ action: "rename", resource: resource("b"), folder: "home" });
  m.host.saved();
  expect(cut()).toEqual(["b", "c"]);
  // A deleted folder takes its contents with it.
  m.host.forgetCut(["folder", "c"]);
  expect(cut()).toEqual(["b"]);
  m.fixture.destroy();
});
