import { afterEach, describe, expect, it, vi } from "vitest";
import type { Resource } from "./resource";
import { actions } from "./workspace";

const i18n = { t: (key: string) => key };
const resource = (
  resourceType: Resource["resourceType"],
  capabilities: string[],
): Resource => ({
  "@id": "r",
  resourceType,
  currentUserPermissions: { capabilities },
});
const enabled = (r: Resource) =>
  actions(r, i18n)
    .filter((a) => a.enabled)
    .map((a) => a.id);

describe("Resource actions", () => {
  afterEach(() => vi.unstubAllGlobals());
  it.each([
    ["populate", "populate"],
    ["readResource", "open"],
    ["copyFromResource", "copy"],
    ["moveResource", "move"],
    ["updateResource", "rename"],
    ["publish", "publish"],
    ["createDraft", "draft"],
    ["deleteResource", "delete"],
    ["enableOpenView", "make-open"],
    ["disableOpenView", "make-not-open"],
  ])(
    "enables only the action that the %s capability allows",
    (capability, action) => {
      const ids = enabled(resource("template", [capability]));
      expect(ids).toEqual(
        capability === "readResource" ? ["open", "permissions", "download"] : [action],
      );
    },
  );
  it("offers OpenView actions only where the deployment runs OpenView", () => {
    const r = resource("template", ["enableOpenView", "disableOpenView"]);
    expect(enabled(r)).toEqual(["make-open", "make-not-open"]);
    vi.stubGlobal("makeOpenEnabled", false);
    expect(enabled(r)).toEqual([]);
  });
  it("offers version actions for templates, elements and fields only", () => {
    const ids = (type: Resource["resourceType"]) =>
      actions(resource(type, []), i18n).map((a) => a.id);
    for (const type of ["element", "field"] as const)
      expect(ids(type)).toContain("publish");
    for (const type of ["instance", "folder"] as const) {
      expect(ids(type)).not.toContain("publish");
      expect(ids(type)).not.toContain("draft");
    }
    expect(ids("folder")).not.toContain("copy");
    expect(ids("instance")).toContain("copy");
    expect(ids("element")).not.toContain("populate");
  });
});
