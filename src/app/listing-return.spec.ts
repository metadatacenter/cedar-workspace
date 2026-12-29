import { beforeEach, describe, expect, it } from "vitest";
import { forgetListing, leaveListing, listingAddress } from "./listing-return";

describe("the way back to the listing", () => {
  beforeEach(() => sessionStorage.clear());

  it("is the listing last left, without the fragment a sign-in can leave in its address", () => {
    expect(listingAddress()).toBe("/dashboard");
    leaveListing(`${location.origin}/dashboard?folderId=folders%2F1&sort=name#code=secret`);
    expect(listingAddress()).toBe("/dashboard?folderId=folders%2F1&sort=name");
  });

  it("is the home folder once forgotten, or when what was kept is no listing", () => {
    leaveListing("/dashboard?search=study");
    forgetListing();
    expect(listingAddress()).toBe("/dashboard");
    leaveListing("/groups");
    expect(listingAddress()).toBe("/dashboard");
  });
});
