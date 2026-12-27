import { describe, expect, it } from "vitest";
import { HttpError } from "./backend.service";
import { folderNameRefusal, refusedFolderName, refusedTakenName } from "./folder-name";

const i18n = { t: (key: string) => key };
const refusal = (status: number, code?: string, parameters: Record<string, unknown> = {}) =>
  new HttpError(status, "Refused", code, undefined, false, {}, undefined, parameters);

describe("folder names", () => {
  it.each(["Reports", "R&D: Étude (2026) + 50% #1", "研究", "a\\b", "“Quoted”", "Emoji 🧬", "a\u200bb"])(
    "takes %j",
    (name) => expect(folderNameRefusal(name, i18n)).toBe(""),
  );
  it.each([
    ["a/b", "ResourceDialog.NameHasSlash"],
    ["a\tb", "ResourceDialog.NameHasControlCharacter"],
    ["a\nb", "ResourceDialog.NameHasControlCharacter"],
    ["a\u2028b", "ResourceDialog.NameHasControlCharacter"],
    ["a\ud800b", "ResourceDialog.NameHasControlCharacter"],
    // The first refused character is the one named.
    ["a\t/b", "ResourceDialog.NameHasControlCharacter"],
  ])("refuses %j", (name, reason) => expect(folderNameRefusal(name, i18n)).toBe(reason));
  it("says which character the server refused, and nothing of another refusal", () => {
    expect(refusedFolderName(refusal(400, "invalidInput", { refusedCharacter: "/" }), i18n)).toBe(
      "ResourceDialog.NameHasSlash",
    );
    expect(refusedFolderName(refusal(400, "invalidInput", { refusedCharacter: "\u0007" }), i18n)).toBe(
      "ResourceDialog.NameHasControlCharacter",
    );
    for (const other of [
      refusal(400),
      refusal(400, "invalidInput", { refusedCharacter: "" }),
      refusal(409, "invalidInput", { refusedCharacter: "/" }),
      new Error("Offline"),
    ])
      expect(refusedFolderName(other, i18n)).toBe("");
  });
  it("tells a taken name from an identity that is taken", () => {
    for (const code of ["nodeAlreadyPresent", "uniqueConstraintCollision"])
      expect(refusedTakenName(refusal(409, code))).toBe(true);
    for (const other of [refusal(409), refusal(409, "resourceAlreadyExists"), refusal(400, "nodeAlreadyPresent"), null])
      expect(refusedTakenName(other)).toBe(false);
  });
});
