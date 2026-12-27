import { describe, expect, it } from "vitest";
import { HttpError } from "./backend.service";
import { outOfReach, readRefusal } from "./read-refusal";

const i18n = { t: (key: string) => key };

describe("refused reads", () => {
  it("say in the page's language that access is gone", () => {
    for (const code of ["noReadAccessToFolder", "noReadAccessToArtifact"])
      expect(readRefusal(new HttpError(403, "Server words", code), i18n, "Lost")).toBe("Lost");
  });
  it("keep the message of any other failure", () => {
    expect(readRefusal(new HttpError(403, "Server words", "other"), i18n, "Lost")).toBe("Server words");
    expect(readRefusal(new HttpError(403, "Server words"), i18n, "Lost")).toBe("Server words");
    expect(readRefusal(new HttpError(500, "Server words", "noReadAccessToFolder"), i18n, "Lost")).toBe("Server words");
    expect(readRefusal("Offline", i18n, "Lost")).toBe("Offline");
  });
  it("leave nothing of an earlier read standing when the item is gone or closed", () => {
    for (const status of [403, 404]) expect(outOfReach(new HttpError(status, ""))).toBe(true);
    for (const error of [new HttpError(500, ""), new HttpError(401, ""), new Error("Offline")])
      expect(outOfReach(error)).toBe(false);
  });
});
