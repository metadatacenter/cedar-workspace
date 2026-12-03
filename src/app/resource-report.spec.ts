import { describe, expect, it, vi } from "vitest";
import { resource, workspaceRig } from "./testing/workspace-fixture";
import { validResourceReport } from "./resource-report";
const r = resource("item", "template");
const malformed: unknown[] = [
  null,
  [],
  {},
  { ...r, "@id": "other" },
  { ...r, resourceType: "folder" },
  ...Object.entries({
    "schema:name": {},
    "bibo:status": 1,
    currentUserPermissions: { capabilities: "updateResource" },
    pathInfo: {},
    versions: [null],
    isBasedOn: "template",
    derivedFrom: { "@id": "x", "pav:version": 1 },
    isOpen: "true",
    numberOfInstances: -1,
    everybodyPermission: [],
  }).map(([key, value]) => ({ ...r, [key]: value })),
];
for (const bad of malformed) {
  it(`rejects malformed report ${JSON.stringify(bad)}`, () =>
    expect(validResourceReport(bad, r)).toBe(false));
  for (const scope of ["enrichment", "detail", "menu"]) {
    it(`${scope} rejects ${JSON.stringify(bad)} without replacing identity or capabilities`, async () => {
      const report = vi
        .fn()
        .mockResolvedValue({ data: scope === "enrichment" ? bad : r });
      const m = await workspaceRig(report);
      report.mockResolvedValue({ data: bad });
      if (scope === "detail") await m.host.select(r);
      if (scope === "menu")
        await m.host.toggleMenu(r, {
          currentTarget: document.createElement("button"),
        } as unknown as MouseEvent);
      await vi.waitFor(() =>
        expect(m.host.error()).toContain("resource details"),
      );
      expect(m.host.rows()).toEqual([r]);
      if (scope === "detail") expect(m.host.selected()).toEqual(r);
      report.mockResolvedValue({ data: r });
      await m.host.select(r);
      expect(m.host.error()).toBe("");
      m.fixture.destroy();
    });
  }
}
it("accepts reduced path resources and inaccessible versions without inventing names", () => {
  expect(
    validResourceReport(
      {
        ...r,
        pathInfo: [{ "@id": "home", isOpen: true }],
        versions: [{ "@id": "old", activeUserCanRead: false }],
        derivedFrom: null,
        everybodyPermission: null,
      },
      r,
    ),
  ).toBe(true);
});

describe("Resource report fields", () => {
  const chain = (key: "pathInfo" | "derivedFrom", levels: number) => {
    let node: Record<string, unknown> = { "@id": "leaf" };
    for (let i = 0; i < levels; i++)
      node = { "@id": "level-" + i, [key]: key === "pathInfo" ? [node] : node };
    return { ...r, [key]: (node as Record<string, unknown>)[key] };
  };
  it("accepts reduced resources sixteen levels deep and refuses one more", () => {
    for (const key of ["pathInfo", "derivedFrom"] as const) {
      expect(validResourceReport(chain(key, 16), r)).toBe(true);
      expect(validResourceReport(chain(key, 17), r)).toBe(false);
    }
  });
  it("accepts a nested resource without a type and refuses one of an unknown type", () => {
    expect(
      validResourceReport({ ...r, pathInfo: [{ "@id": "home" }] }, r),
    ).toBe(true);
    for (const resourceType of ["folders", 5, ["folder"]])
      expect(
        validResourceReport(
          { ...r, pathInfo: [{ "@id": "home", resourceType }] },
          r,
        ),
      ).toBe(false);
  });
  it("accepts the known shares with everybody only", () => {
    for (const everybodyPermission of ["read", "write", "none"])
      expect(validResourceReport({ ...r, everybodyPermission }, r)).toBe(true);
    for (const everybodyPermission of ["admin", 5])
      expect(validResourceReport({ ...r, everybodyPermission }, r)).toBe(false);
  });
  it("accepts a whole, nonnegative instance count", () => {
    expect(validResourceReport({ ...r, numberOfInstances: 0 }, r)).toBe(true);
    expect(validResourceReport({ ...r, numberOfInstances: 3 }, r)).toBe(true);
    expect(validResourceReport({ ...r, numberOfInstances: 1.5 }, r)).toBe(
      false,
    );
  });
  it("checks the permissions of nested resources", () => {
    const nested = (currentUserPermissions: unknown) =>
      validResourceReport(
        { ...r, versions: [{ "@id": "old", currentUserPermissions }] },
        r,
      );
    expect(
      nested({
        capabilities: ["read"],
        availableActions: null,
        role: "owner",
        owner: true,
      }),
    ).toBe(true);
    expect(nested("read")).toBe(false);
    expect(nested({ capabilities: "read" })).toBe(false);
    expect(nested({ availableActions: ["read", ""] })).toBe(false);
    expect(nested({ role: 5 })).toBe(false);
    expect(nested({ owner: "yes" })).toBe(false);
  });
  it("refuses a version list with any invalid entry", () => {
    expect(
      validResourceReport(
        { ...r, versions: [{ "@id": "a" }, { "@id": "" }] },
        r,
      ),
    ).toBe(false);
  });
});
