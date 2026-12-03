import { describe, expect, it } from "vitest";
import { HttpError } from "./backend.service";
import {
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
});
