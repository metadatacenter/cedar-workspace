import { expect, it, vi } from "vitest";
import { workspaceRig, resource, deferred } from "./testing/workspace-fixture";

for (const transition of ["destroy", "navigate", "none"])
  for (const failure of [true, false])
    it(`move ${failure ? "failure" : "success"} after ${transition} belongs only to its original view`, async () => {
      const m = await workspaceRig();
      const pending = deferred<{ moved: string[]; failed: [] }>();
      m.move.mockReturnValue(pending.promise);
      const moving = m.host.moveItems([resource("item")], "target");
      if (transition === "destroy") m.fixture.destroy();
      if (transition === "navigate") await m.host.load();
      m.api.request.mockClear();
      failure
        ? pending.reject(new Error("Move failed"))
        : pending.resolve({ moved: ["item"], failed: [] });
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
    m.host.params.set(listing, value);
    const paste = new KeyboardEvent("keydown", { key: "v", ctrlKey: true, cancelable: true });
    Object.defineProperty(paste, "target", { value: document.createElement("div") });
    m.host.explorerKeys(paste);
    if (listing === "folderId")
      expect(moveItems).toHaveBeenCalledExactlyOnceWith([resource("item")], "home");
    else expect(moveItems).not.toHaveBeenCalled();
    expect(paste.defaultPrevented).toBe(listing === "folderId");
    m.fixture.destroy();
  });
