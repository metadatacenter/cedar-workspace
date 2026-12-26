import { TestBed } from "@angular/core/testing";
import { describe, expect, it } from "vitest";
import { HttpError } from "./backend.service";
import { categoryRefusal } from "./category-refusal";
import { I18n } from "./i18n";

describe("a refused category change", () => {
  const worded = (status: number, code: string, parameters: Record<string, unknown> = {}) =>
    categoryRefusal(
      new HttpError(status, "The server's words", code, undefined, false, {}, undefined, parameters),
      TestBed.inject(I18n),
    );

  it("is worded in the page's language by the code the server gives it", () => {
    expect(worded(409, "uniqueConstraintCollision", { name: "CDE" })).toBe("There is already a category named “CDE” here.");
    expect(worded(409, "categoryAlreadyPresent", { name: "CDE" })).toBe("There is already a category named “CDE” here.");
    expect(worded(400, "invalidInput", { maximumLength: 1000, length: 2000 })).toBe(
      "A name can have at most 1000 characters, and this one has 2000.",
    );
    expect(worded(403, "noWriteAccessToCategory")).toBe("Your role on this category no longer allows this change.");
    for (const code of ["categoryNotFound", "parentCategoryNotFound"])
      expect(worded(404, code)).toBe("This category was not found. It may have been deleted.");
    for (const code of ["userNotFound", "groupNotFound"])
      expect(worded(404, code)).toBe("A user or group in this change was not found. It may have been deleted.");
  });

  it("keeps the server's words when the page has none, or lacks what they are about", () => {
    for (const code of ["uniqueConstraintCollision", "invalidInput", "malformedJsonRequestBody"])
      expect(worded(400, code)).toBe("The server's words");
    expect(categoryRefusal(new Error("No answer"), TestBed.inject(I18n))).toBe("No answer");
    expect(categoryRefusal("Odd", TestBed.inject(I18n))).toBe("Odd");
  });
});
