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
});
