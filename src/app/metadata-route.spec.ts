import { describe, expect, it } from "vitest";
import { UrlSegment, UrlSegmentGroup } from "@angular/router";
import { metadataRoute } from "./metadata-route";

const match = (...paths: string[]) =>
  metadataRoute(
    paths.map((path) => new UrlSegment(path, {})),
    new UrlSegmentGroup([], {}),
    {},
  );

describe("Metadata editor route", () => {
  it("takes the mode and the whole remaining path as the identity", () => {
    const result = match(
      "instances",
      "edit",
      "https:",
      "",
      "repo.example",
      "x",
    );
    expect(result?.consumed).toHaveLength(6);
    expect(result?.posParams?.["mode"]?.path).toBe("edit");
    expect(result?.posParams?.["id"]?.path).toBe("https://repo.example/x");
    expect(match("instances", "create", "t")?.posParams?.["mode"]?.path).toBe(
      "create",
    );
  });
  it.each([
    [[]],
    [["instances"]],
    [["instances", "edit"]],
    [["templates", "edit", "x"]],
    [["instances", "view", "x"]],
    [["value-constraints", "edit", "10000000-0000-4000-8000-000000000001"]],
    [["value-constraints", "create"]],
    [["instances", "edit", "value-constraints", "10000000-0000-4000-8000-000000000001"]],
    [["instances", "create", "value-constraints", "10000000-0000-4000-8000-000000000001"]],
    [
      [
        "instances",
        "create",
        "https:",
        "",
        "repo.metadatacenter.org",
        "value-constraints",
        "10000000-0000-4000-8000-000000000001",
      ],
    ],
    [
      [
        "instances",
        "edit",
        encodeURIComponent(
          "https://repo.metadatacenter.org/value-constraints/10000000-0000-4000-8000-000000000001",
        ),
      ],
    ],
  ])("does not match %j", (paths) => {
    expect(match(...paths)).toBeNull();
  });
});
