import { describe, expect, it } from "vitest";
import { inheritedRoles } from "./inherited-roles";
import type { Grant, Permissions } from "./permissions-dialog";

const person = (id: string) => ({ "@id": id });
const roles = (owner: string, users: Record<string, string> = {}): Permissions => ({
  owner: person(owner),
  userPermissions: Object.entries(users).map(([id, role]) => ({ user: person(id), role })),
  groupPermissions: [],
});
const grantsIn = (p: Permissions): Grant[] => p.userPermissions.map(({ user, role }) => ({ node: user, role, kind: "user" }));
const order = ["viewer", "editor", "manager"];
const inherited = (direct: Permissions | null, above: [string, Permissions][], everyones?: string) =>
  inheritedRoles(direct, above.map(([from, permissions]) => ({ from, permissions })), grantsIn, order, everyones)
    .map(({ node, role, from }) => `${node["@id"]} ${role} from ${from}`);

describe("the roles that come from what contains a thing", () => {
  it("gives each person the strongest, from the nearest container that has it", () => {
    expect(
      inherited(roles("ann"), [
        ["near", roles("ann", { bob: "viewer", cat: "editor" })],
        ["far", roles("ann", { bob: "manager", cat: "editor" })],
      ]),
    ).toEqual(["bob manager from far", "cat editor from near"]);
  });
  it("makes the owner of a container a Manager of what it holds", () => {
    expect(inherited(roles("ann"), [["near", roles("bob")]])).toEqual(["bob manager from near"]);
  });
  it("leaves out what adds nothing to a role held already, to ownership, or to what every user has", () => {
    const above: [string, Permissions][] = [["near", roles("ann", { bob: "viewer", cat: "editor", dan: "viewer" })]];
    expect(inherited(roles("ann", { bob: "viewer", cat: "viewer" }), above)).toEqual([
      "cat editor from near", "dan viewer from near",
    ]);
    expect(inherited(roles("ann", { bob: "viewer", cat: "viewer" }), above, "viewer")).toEqual(["cat editor from near"]);
    expect(inherited(roles("ann"), [["near", roles("eve", { ann: "manager" })]])).toEqual(["eve manager from near"]);
  });
  it("has none before the thing's own roles are read", () => {
    expect(inherited(null, [["near", roles("bob")]])).toEqual([]);
  });
});
