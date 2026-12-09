import { describe, expect, it } from "vitest";
import { OperationCoordinator } from "./operation-coordinator";

describe("Operation coordinator", () => {
  it("reports each scope's latest operation", () => {
    const c = new OperationCoordinator<"load" | "save">();
    const load = c.begin("load");
    expect(c.report).toEqual([
      { scope: "load", status: "pending", message: "" },
    ]);
    load.fail("Lost");
    expect(c.report).toEqual([
      { scope: "load", status: "error", message: "Lost" },
    ]);
    c.begin("save").finish();
    expect(c.report).toEqual([
      { scope: "load", status: "error", message: "Lost" },
      { scope: "save", status: "ready", message: "" },
    ]);
  });
  it("records nothing once disposed", () => {
    const c = new OperationCoordinator<"load">();
    c.dispose();
    const load = c.begin("load");
    expect(c.report).toEqual([]);
    expect(load.current()).toBe(false);
    expect(c.active).toBe(false);
  });
  it("replaces an invalidated scope's operation", () => {
    const c = new OperationCoordinator<"load" | "save">();
    const load = c.begin("load");
    const decision = c.checkpoint();
    c.begin("save", ["load"]);
    expect(load.current()).toBe(false);
    expect(decision()).toBe(false);
    expect(c.report.map((r) => r.scope)).toEqual(["save"]);
  });
  // A read passes the signal to its requests, so a read whose answer nothing will use ends.
  it("aborts an operation's signal once it is replaced, cancelled or disposed, and not when it ends", () => {
    const c = new OperationCoordinator<"load" | "browse" | "save">();
    const first = c.begin("load");
    const browse = c.begin("browse");
    const save = c.begin("save");
    save.finish();
    expect([first, browse, save].map((op) => op.signal.aborted)).toEqual([false, false, false]);
    const second = c.begin("load");
    expect(first.signal.aborted).toBe(true);
    c.begin("save", ["browse"]);
    expect(browse.signal.aborted).toBe(true);
    expect(save.signal.aborted).toBe(true);
    c.cancel("load");
    expect(second.signal.aborted).toBe(true);
    const third = c.begin("load");
    c.dispose();
    expect(third.signal.aborted).toBe(true);
    expect(c.begin("load").signal.aborted).toBe(true);
  });
});
