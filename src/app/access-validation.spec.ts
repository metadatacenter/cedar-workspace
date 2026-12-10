import { describe, expect, it } from "vitest";
import {
  samePermissions,
  uniquePrincipals,
  validAccessReport,
  validPermissions,
  validPrincipal,
} from "./access-validation";
import type { Permissions, Principal } from "./permissions-dialog";
import type { Resource } from "./resource";
import { defined } from "../testing/defined";

const owner: Principal = { "@id": "https://repo.example/users/owner" };
const alice: Principal = { "@id": "https://repo.example/users/alice" };
const team: Principal = { "@id": "https://repo.example/groups/team" };
const everybody: Principal = {
  "@id": "https://repo.example/groups/everybody",
  specialGroup: "EVERYBODY",
};
/** Permissions as the server sends them, before validation, when any grant can be malformed. */
const permissions = (users: unknown[] = [], groups: unknown[] = []) => ({
  owner,
  userPermissions: users,
  groupPermissions: groups,
});

describe("Principal validation", () => {
  it.each(["schema:name", "firstName", "lastName"])(
    "refuses a principal whose %s is not text",
    (key) => {
      expect(validPrincipal({ ...alice, [key]: "Alice" })).toBe(true);
      expect(validPrincipal({ ...alice, [key]: null })).toBe(true);
      expect(validPrincipal({ ...alice, [key]: 7 })).toBe(false);
    },
  );
  it("accepts a special group marker as a flag or a nonempty name only", () => {
    expect(validPrincipal({ ...team, specialGroup: true })).toBe(true);
    expect(validPrincipal({ ...team, specialGroup: "EVERYBODY" })).toBe(true);
    expect(validPrincipal({ ...team, specialGroup: " " })).toBe(false);
    expect(validPrincipal({ ...team, specialGroup: 1 })).toBe(false);
  });
  it("refuses a list that names one principal twice", () => {
    expect(uniquePrincipals([alice, team])).toBe(true);
    expect(uniquePrincipals([alice, { ...alice }])).toBe(false);
    expect(uniquePrincipals([alice, { "@id": "" }])).toBe(false);
  });
});

describe("Permission validation", () => {
  it("accepts every role for users and named groups", () => {
    expect(
      validPermissions(
        permissions(
          [{ user: alice, role: "manager" }],
          [{ group: team, role: "editor" }],
        ),
        [],
      ),
    ).toBe(true);
  });
  it("refuses an invalid grant in either list", () => {
    const good = { user: alice, role: "viewer" };
    expect(validPermissions(permissions([good], [null]), [])).toBe(
      false,
    );
    expect(validPermissions(permissions([null], []), [])).toBe(false);
    expect(
      validPermissions(
        permissions([good], [{ group: team, role: "owner" }]),
        [],
      ),
    ).toBe(false);
    expect(
      validPermissions(
        permissions([good], [{ group: { "@id": "" }, role: "viewer" }]),
        [],
      ),
    ).toBe(false);
  });
  it("refuses a role outside viewer, editor and manager", () => {
    expect(
      validPermissions(permissions([{ user: alice, role: "owner" }]), []),
    ).toBe(false);
    expect(
      validPermissions(permissions([{ user: alice, role: undefined }]), []),
    ).toBe(false);
  });
  it("refuses a principal granted twice, across the user and group lists too", () => {
    expect(
      validPermissions(
        permissions([
          { user: alice, role: "viewer" },
          { user: alice, role: "editor" },
        ]),
        [],
      ),
    ).toBe(false);
    expect(
      validPermissions(
        permissions(
          [{ user: team, role: "viewer" }],
          [{ group: team, role: "viewer" }],
        ),
        [],
      ),
    ).toBe(false);
  });
  it("lets a special group only view, by its own marker or by the group list", () => {
    expect(
      validPermissions(
        permissions([], [{ group: everybody, role: "viewer" }]),
        [],
      ),
    ).toBe(true);
    expect(
      validPermissions(
        permissions([], [{ group: everybody, role: "editor" }]),
        [],
      ),
    ).toBe(false);
    const unmarked = { "@id": everybody["@id"] };
    expect(
      validPermissions(permissions([], [{ group: unmarked, role: "editor" }]), [
        everybody,
      ]),
    ).toBe(false);
    expect(
      validPermissions(permissions([], [{ group: unmarked, role: "viewer" }]), [
        everybody,
      ]),
    ).toBe(true);
  });
  it("lets an ordinary group hold any role while a special group is listed", () => {
    expect(
      validPermissions(permissions([], [{ group: team, role: "manager" }]), [
        everybody,
        team,
      ]),
    ).toBe(true);
  });
  it("does not apply the special group rule to a user grant", () => {
    expect(
      validPermissions(permissions([{ user: everybody, role: "editor" }]), []),
    ).toBe(true);
  });
});

describe("Access report validation", () => {
  const resource: Resource = {
    "@id": "https://repo.example/templates/t",
    resourceType: "template",
  };
  const report = (currentUserPermissions: unknown) => ({
    ...resource,
    currentUserPermissions,
  });
  it("accepts absent or nonempty capability lists", () => {
    expect(validAccessReport(report({}), resource)).toBe(true);
    expect(
      validAccessReport(
        report({ capabilities: ["read"], availableActions: null }),
        resource,
      ),
    ).toBe(true);
  });
  it("refuses a report without a permissions object", () => {
    expect(validAccessReport(report(undefined), resource)).toBe(false);
    expect(validAccessReport(report(["read"]), resource)).toBe(false);
  });
  it.each(["capabilities", "availableActions"])(
    "refuses %s that is not a list of nonempty names",
    (key) => {
      expect(validAccessReport(report({ [key]: "read" }), resource)).toBe(
        false,
      );
      expect(validAccessReport(report({ [key]: ["read", ""] }), resource)).toBe(
        false,
      );
    },
  );
  it("refuses a report about another resource or kind", () => {
    expect(
      validAccessReport(
        { ...report({}), "@id": "https://repo.example/templates/u" },
        resource,
      ),
    ).toBe(false);
    expect(
      validAccessReport({ ...report({}), resourceType: "element" }, resource),
    ).toBe(false);
  });
});

describe("Permission comparison", () => {
  const base: Permissions = {
    owner,
    userPermissions: [{ user: alice, role: "viewer" }],
    groupPermissions: [{ group: team, role: "editor" }],
  };
  it("ignores order and display names", () => {
    const reordered: Permissions = {
      owner: { ...owner, "schema:name": "Owner" },
      userPermissions: [
        { user: { "@id": "https://repo.example/users/bob" }, role: "editor" },
        { user: { ...alice, firstName: "Alice" }, role: "viewer" },
      ],
      groupPermissions: base.groupPermissions,
    };
    const withBob: Permissions = {
      ...base,
      userPermissions: [...base.userPermissions, defined(reordered.userPermissions[0], "first reordered grant")],
    };
    expect(samePermissions(reordered, withBob)).toBe(true);
  });
  it("tells apart a changed owner, user, group or role", () => {
    expect(samePermissions({ ...base, owner: alice }, base)).toBe(false);
    expect(
      samePermissions(
        { ...base, userPermissions: [{ user: owner, role: "viewer" }] },
        base,
      ),
    ).toBe(false);
    expect(
      samePermissions(
        { ...base, groupPermissions: [{ group: team, role: "viewer" }] },
        base,
      ),
    ).toBe(false);
    expect(
      samePermissions(
        { ...base, groupPermissions: [{ group: everybody, role: "editor" }] },
        base,
      ),
    ).toBe(false);
  });
  it("validates large principal directories and special-group restrictions consistently", () => {
    const users = Array.from({ length: 1000 }, (_, i) => ({
      "@id": `https://repo.example/users/u${i}`,
      firstName: "User",
      lastName: String(i),
    }));
    const groups = [team, everybody];
    expect(uniquePrincipals(users)).toBe(true);
    expect(uniquePrincipals([...users, users[500]])).toBe(false);
    expect(
      validPermissions(
        {
          owner,
          userPermissions: users.slice(0, 200).map((user) => ({ user, role: "viewer" })),
          groupPermissions: [{ group: everybody, role: "viewer" }],
        },
        groups,
      ),
    ).toBe(true);
    expect(
      validPermissions(
        {
          owner,
          userPermissions: [],
          groupPermissions: [{ group: { "@id": everybody["@id"] }, role: "editor" }],
        },
        groups,
      ),
    ).toBe(false);
  });
});
