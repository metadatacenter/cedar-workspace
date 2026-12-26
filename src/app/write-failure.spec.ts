import { describe, expect, it } from "vitest";
import { HttpError } from "./backend.service";
import {
  refusedByCategoryTree,
  refusedByFeatureSwitch,
  refusedToNonOwner,
  uncertainWrite,
  writeRequiresRecovery,
} from "./write-failure";

const http = (status: number, code?: string) =>
  new HttpError(status, "failed", code);

describe("Write failure classification", () => {
  it.each([0, 200, 204, 299, 408, 500, 503])(
    "leaves a write with status %i uncertain",
    (status) => {
      expect(uncertainWrite(http(status))).toBe(true);
    },
  );
  it.each([199, 300, 400, 404, 409, 412, 499])(
    "knows a write with status %i did not commit",
    (status) => {
      expect(uncertainWrite(http(status))).toBe(false);
    },
  );
  it("leaves a failure that is not an HTTP reply uncertain", () => {
    expect(uncertainWrite(new Error("lost"))).toBe(true);
  });
  it("recognizes only the server's owner-only versioning refusal", () => {
    expect(refusedToNonOwner(http(403, "versioningOnlyByOwner"))).toBe(true);
    expect(refusedToNonOwner(http(403, "other"))).toBe(false);
    expect(refusedToNonOwner(http(403))).toBe(false);
    expect(refusedToNonOwner(http(400, "versioningOnlyByOwner"))).toBe(false);
    expect(
      refusedToNonOwner({ status: 403, code: "versioningOnlyByOwner" }),
    ).toBe(false);
  });
  it.each([401, 403, 404, 409, 412, 428])(
    "requires recovery after a %i refusal",
    (status) => {
      expect(writeRequiresRecovery(http(status))).toBe(true);
    },
  );
  it("does not require recovery after a refusal that settles the outcome", () => {
    expect(writeRequiresRecovery(http(400))).toBe(false);
    expect(writeRequiresRecovery(http(422))).toBe(false);
  });
  it.each(["categoryAlreadyPresent", "uniqueConstraintCollision", "categoryCanNotBeDeleted"])(
    "knows a 409 under %s for a refusal by the category tree, which only the Categories page treats as settled",
    (code) => {
      expect(refusedByCategoryTree(http(409, code))).toBe(true);
      expect(refusedByCategoryTree(http(400, code))).toBe(false);
      expect(writeRequiresRecovery(http(409, code))).toBe(true);
    },
  );
  it("takes no other conflict for a refusal by the category tree", () => {
    expect(refusedByCategoryTree(http(409))).toBe(false);
    expect(refusedByCategoryTree(http(409, "other"))).toBe(false);
    expect(refusedByCategoryTree({ status: 409, code: "categoryAlreadyPresent" })).toBe(false);
  });
  // Each value-constraint switch defaults on. A deployment that turns one off refuses the write with a
  // 403 under that switch's reason, and nothing was written.
  const switched = (status: number, reason?: string) =>
    new HttpError(status, "refused", "valueConstraintNotCreated", undefined, false, {}, reason);
  it.each(["definitionWritesDisabled", "bindingWritesDisabled", "compositionDisabled"])(
    "knows a 403 under %s settles the outcome",
    (reason) => {
      expect(refusedByFeatureSwitch(switched(403, reason))).toBe(true);
      expect(writeRequiresRecovery(switched(403, reason))).toBe(false);
    },
  );
  it("recognizes a switch only from a 403 under one of its reasons", () => {
    expect(refusedByFeatureSwitch(switched(400, "compositionDisabled"))).toBe(false);
    expect(refusedByFeatureSwitch(switched(403, "compositionUnavailable"))).toBe(false);
    expect(refusedByFeatureSwitch(switched(403))).toBe(false);
    expect(refusedByFeatureSwitch({ status: 403, reason: "compositionDisabled" })).toBe(false);
    expect(writeRequiresRecovery(switched(403))).toBe(true);
  });
});
