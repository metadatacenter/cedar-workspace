import { describe, expect, it } from "vitest";
import { Route, UrlSegment, UrlSegmentGroup } from "@angular/router";
import { metadataRoute } from "./metadata-route";

const match = (...paths: string[]) =>
  metadataRoute(
    paths.map((path) => new UrlSegment(path, {})),
    new UrlSegmentGroup([], {}),
    {} as Route,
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
  ])("does not match %j", (paths) => {
    expect(match(...paths)).toBeNull();
  });
});
