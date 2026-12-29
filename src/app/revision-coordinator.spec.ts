import { describe, expect, it } from "vitest";
import { HttpError } from "./backend.service";
import { RevisionCoordinator } from "./revision-coordinator";
import { defined } from "../testing/defined";

const uncertain = new HttpError(503, "Unavailable");

describe("Revision coordinator", () => {
  it("reports its phase, recovery and operations", () => {
    const c = new RevisionCoordinator();
    expect(c.report).toEqual({
      phase: "idle",
      reloadRequired: false,
      operations: [],
    });
    const read = defined(c.read(), "read");
    expect(c.report).toEqual({
      phase: "read",
      reloadRequired: false,
      operations: [{ scope: "read", status: "pending", message: "" }],
    });
    read.finish();
    expect(c.report.operations).toEqual([
      { scope: "read", status: "ready", message: "" },
    ]);
    defined(c.write(), "write").fail(new Error("Refused"));
    expect(c.report.operations).toEqual([
      { scope: "write", status: "error", message: "Refused" },
    ]);
  });
  it("expires a decision when an operation starts, when decisions are invalidated, and on reset", () => {
    const c = new RevisionCoordinator();
    const decision = c.checkpoint();
    expect(decision()).toBe(true);
    defined(c.read(), "read").finish();
    expect(decision()).toBe(false);

    const afterRead = c.checkpoint();
    c.invalidateDecisions();
    defined(c.read(), "read").finish();
    expect(afterRead()).toBe(false);

    const beforeInvalidation = c.checkpoint();
    defined(c.read(), "read").finish();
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
    defined(c.write(), "write").fail(uncertain);
    expect(c.reloadRequired()).toBe(true);
    expect(c.write()).toBeNull();
    const independent = defined(c.write(true), "independent write");
    independent.finish();
    expect(c.reloadRequired()).toBe(true);
    defined(c.read(), "read").finish();
    expect(c.reloadRequired()).toBe(false);
    expect(c.write()).not.toBeNull();
  });
  it("lets its screen say which failed writes need a read", () => {
    const refused = new HttpError(409, "Taken", "taken");
    const c = new RevisionCoordinator((error) => error !== refused);
    defined(c.write(), "write").fail(refused);
    expect(c.reloadRequired()).toBe(false);
    defined(c.write(), "write").fail(uncertain);
    expect(c.reloadRequired()).toBe(true);
  });
  it("ignores the outcome of a superseded operation", () => {
    const c = new RevisionCoordinator();
    const first = defined(c.read(), "read");
    const second = defined(c.read(), "read");
    first.finish();
    expect(c.phase()).toBe("read");
    first.fail(new Error("Late"));
    expect(c.phase()).toBe("read");
    second.finish();
    expect(c.phase()).toBe("idle");
  });
  it("forgets a finished read when a write starts", () => {
    const c = new RevisionCoordinator();
    defined(c.read(), "read").finish();
    c.write();
    expect(c.report.operations).toEqual([
      { scope: "write", status: "pending", message: "" },
    ]);
  });
  it("forgets a finished write when a read starts", () => {
    const c = new RevisionCoordinator();
    defined(c.write(), "write").finish();
    c.read();
    expect(c.report.operations).toEqual([
      { scope: "read", status: "pending", message: "" },
    ]);
  });
  it("cancels the current operation and recovery on reset", () => {
    const c = new RevisionCoordinator();
    defined(c.write(), "write").fail(uncertain);
    const read = defined(c.read(), "read");
    c.reset();
    expect(read.current()).toBe(false);
    expect(c.phase()).toBe("idle");
    expect(c.reloadRequired()).toBe(false);
    const write = defined(c.write(), "write");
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
