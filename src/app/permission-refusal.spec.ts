import { TestBed } from "@angular/core/testing";
import { describe, expect, it } from "vitest";
import { HttpError } from "./backend.service";
import { I18n } from "./i18n";
import { permissionRefusal } from "./permission-refusal";

describe("a refusal about permissions", () => {
  const worded = (status: number, code?: string, parameters: Record<string, unknown> = {}) =>
    permissionRefusal(
      new HttpError(status, "The server's words", code, undefined, false, {}, undefined, parameters),
      TestBed.inject(I18n),
    );

  it("is worded in the page's language by the code or status the server gives it", () => {
    for (const code of ["nodeNotFound", "artifactNotFound", undefined])
      expect(worded(404, code)).toBe("This resource was not found. It may have been deleted.");
    for (const code of ["userNotFound", "groupNotFound"])
      expect(worded(404, code)).toBe("A user or group in this change was not found. It may have been deleted.");
    expect(worded(403, "noReadAccessToResource")).toBe("You no longer have access to this resource.");
    expect(worded(403, "noWriteAccessToResource", { requiredCapability: "manageGrants" })).toBe(
      "You can no longer change who has access to this resource, so this change was not made.",
    );
    expect(worded(403, "noWriteAccessToResource", { requiredCapability: "transferOwnership" })).toBe(
      "Only the owner can transfer ownership.",
    );
    expect(worded(502)).toBe("Something went wrong on the server (502). Reload permissions to continue.");
  });

  it("keeps the words of any other failure", () => {
    expect(worded(400, "missingParameter")).toBe("The server's words");
    expect(worded(0)).toBe("The server's words");
    expect(permissionRefusal(new Error("No answer"), TestBed.inject(I18n))).toBe("No answer");
  });
});
