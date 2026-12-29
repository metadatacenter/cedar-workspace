import { expect, it } from "vitest";
import { workspaceRig, resource } from "./testing/workspace-fixture";
import { defined } from "../testing/defined";

it("keeps failed moves selected through refresh outages and reconciles selection after recovery", async () => {
  const m = await workspaceRig();
  const items = [resource("a"), resource("b"), resource("c")];
  // Each artifact's details are its own.
  m.api.report.mockImplementation(async (r: unknown) => ({ data: r }));
  m.host.rows.set(items);
  m.host.selectionIds.set(items.map((r) => r["@id"]));
  m.move.mockResolvedValue({
    moved: ["a"],
    failed: [
      { resource: items[1], message: "Lost reply" },
      { resource: items[2], message: "Move refused" },
    ],
    target: resource("Reports", "folder"),
  });
  const original = defined(m.api.request.getMockImplementation(), "server");
  let unavailable = true;
  m.api.request.mockImplementation(async (path) => {
    if (path.includes("/contents")) {
      if (unavailable) throw new Error("Refresh unavailable");
      return { data: { resources: [defined(items[2], "third item")], totalCount: 1, pathInfo: [] } };
    }
    return original(path);
  });
  await m.host.moveItems(items, "target");
  expect(m.host.notice()).toBe("Moved “a” to Reports.");
  expect(m.host.error()).toContain("Refresh unavailable");
  expect(m.host.error()).toContain("Lost reply");
  expect(m.host.error()).toContain("Move refused");
  expect(m.host.selectionIds()).toEqual(["b", "c"]);
  await m.host.load(true);
  expect(m.host.selectionIds()).toEqual(["b", "c"]);
  expect(m.move).toHaveBeenCalledTimes(1);
  unavailable = false;
  await m.host.load(true);
  expect(m.host.selectionIds()).toEqual(["c"]);
  // The one item left selected shows its details, as a click on it would.
  expect(m.host.selected()?.["@id"]).toBe("c");
  expect(m.host.error()).toBe("");
  expect(m.move).toHaveBeenCalledTimes(1);
  m.fixture.destroy();
});

it("does not carry a failed move's pending selection into a new listing", async () => {
  const m = await workspaceRig();
  const item = resource("item");
  m.move.mockResolvedValue({
    moved: [],
    failed: [{ resource: item, message: "Lost reply" }],
  });
  const original = defined(m.api.request.getMockImplementation(), "server");
  m.api.request.mockRejectedValue(new Error("Refresh unavailable"));
  await m.host.moveItems([item], "target");
  expect(m.host.selectionIds()).toEqual(["item"]);
  m.api.request.mockImplementation(original);
  await m.host.load();
  await m.host.load(true);
  expect(m.host.selectionIds()).toEqual([]);
  m.fixture.destroy();
});

it("shows the details of the one item whose move failed beside its highlighted row", async () => {
  const m = await workspaceRig();
  const items = [resource("a"), resource("b")];
  m.api.report.mockImplementation(async (r: unknown) => ({ data: r }));
  m.host.rows.set(items);
  m.host.selectionIds.set(["a", "b"]);
  m.move.mockResolvedValue({ moved: ["a"], failed: [{ resource: items[1], message: "Move refused" }], target: resource("Reports", "folder") });
  const original = defined(m.api.request.getMockImplementation(), "server");
  m.api.request.mockImplementation(async (path, ...rest) =>
    path.includes("/contents")
      ? { data: { resources: [defined(items[1], "second item")], totalCount: 1, pathInfo: [] } }
      : original(path, ...rest));
  await m.host.moveItems(items, "target");
  expect(m.host.selectionIds()).toEqual(["b"]);
  expect(m.host.selected()?.["@id"]).toBe("b");
  expect(m.host.error()).toContain("Move refused");
  m.fixture.destroy();
});

it("a move that moved nothing reports its failures and no count", async () => {
  const m = await workspaceRig();
  const item = resource("item");
  m.move.mockResolvedValue({ moved: [], failed: [{ resource: item, message: "Move refused" }] });
  await m.host.moveItems([item], "target");
  expect(m.host.notice()).toBe("");
  expect(m.host.error()).toContain("Move refused");
  m.fixture.destroy();
});
