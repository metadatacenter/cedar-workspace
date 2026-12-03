import { describe, expect, it } from "vitest";
import { HttpError } from "./backend.service";
import { RevisionCoordinator } from "./revision-coordinator";

const uncertain = new HttpError(503, "Unavailable");

describe("Revision coordinator", () => {
  it("reports its phase, recovery and operations", () => {
    const c = new RevisionCoordinator();
    expect(c.report).toEqual({
      phase: "idle",
      reloadRequired: false,
      operations: [],
    });
    const read = c.read()!;
    expect(c.report).toEqual({
      phase: "read",
      reloadRequired: false,
      operations: [{ scope: "read", status: "pending", message: "" }],
    });
    read.finish();
    expect(c.report.operations).toEqual([
      { scope: "read", status: "ready", message: "" },
    ]);
    c.write()!.fail(new Error("Refused"));
    expect(c.report.operations).toEqual([
      { scope: "write", status: "error", message: "Refused" },
    ]);
  });
  it("expires a decision when an operation starts, when decisions are invalidated, and on reset", () => {
    const c = new RevisionCoordinator();
    const decision = c.checkpoint();
    expect(decision()).toBe(true);
    c.read()!.finish();
    expect(decision()).toBe(false);

    const afterRead = c.checkpoint();
    c.invalidateDecisions();
    c.read()!.finish();
    expect(afterRead()).toBe(false);

    const beforeInvalidation = c.checkpoint();
    c.read()!.finish();
    c.invalidateDecisions();
    expect(beforeInvalidation()).toBe(false);

    const beforeReset = c.checkpoint();
    c.invalidateDecisions();
    c.reset();
    expect(beforeReset()).toBe(false);
  });
  it("lets no decision stand while an operation runs", () => {
    const c = new RevisionCoordinator();
    c.read();
    expect(c.checkpoint()()).toBe(false);
  });
  it("starts no write while a read runs", () => {
    const c = new RevisionCoordinator();
    c.read();
    expect(c.write()).toBeNull();
    expect(c.write(true)).toBeNull();
  });
  it("requires a read after an uncertain write, unless the next write is independent", () => {
    const c = new RevisionCoordinator();
    c.write()!.fail(uncertain);
    expect(c.reloadRequired()).toBe(true);
    expect(c.write()).toBeNull();
    const independent = c.write(true)!;
    independent.finish();
    expect(c.reloadRequired()).toBe(true);
    c.read()!.finish();
    expect(c.reloadRequired()).toBe(false);
    expect(c.write()).not.toBeNull();
  });
  it("ignores the outcome of a superseded operation", () => {
    const c = new RevisionCoordinator();
    const first = c.read()!;
    const second = c.read()!;
    first.finish();
    expect(c.phase()).toBe("read");
    first.fail(new Error("Late"));
    expect(c.phase()).toBe("read");
    second.finish();
    expect(c.phase()).toBe("idle");
  });
  it("forgets a finished read when a write starts", () => {
    const c = new RevisionCoordinator();
    c.read()!.finish();
    c.write();
    expect(c.report.operations).toEqual([
      { scope: "write", status: "pending", message: "" },
    ]);
  });
  it("forgets a finished write when a read starts", () => {
    const c = new RevisionCoordinator();
    c.write()!.finish();
    c.read();
    expect(c.report.operations).toEqual([
      { scope: "read", status: "pending", message: "" },
    ]);
  });
  it("cancels the current operation and recovery on reset", () => {
    const c = new RevisionCoordinator();
    c.write()!.fail(uncertain);
    const read = c.read()!;
    c.reset();
    expect(read.current()).toBe(false);
    expect(c.phase()).toBe("idle");
    expect(c.reloadRequired()).toBe(false);
    const write = c.write()!;
    c.reset();
    expect(write.current()).toBe(false);
  });
  it("does nothing on reset once disposed", () => {
    const c = new RevisionCoordinator();
    c.read();
    c.dispose();
    c.reset();
    expect(c.phase()).toBe("read");
    expect(c.read()).toBeNull();
  });
});
