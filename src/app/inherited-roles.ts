import type { Grant, Permissions } from "./permissions-dialog";

/** The roles on something that contains another thing, such as a folder, and its name. */
export interface RolesAbove {
  from: string;
  permissions: Permissions;
}
/** A role someone has on a thing through what contains it. */
export interface InheritedRole extends Grant {
  from: string;
}

/**
 * The roles that reach a thing from what contains it, where they are changed, with one for each user or
 * group. `above` has the nearest container first. `order` has every role, each allowing all that those
 * before it do. The owner of a container manages what it holds. A role that adds nothing to what its
 * holder already has is left out, and so is `everyones`, a role that every user has.
 */
export function inheritedRoles(
  direct: Permissions | null,
  above: readonly RolesAbove[],
  grantsIn: (permissions: Permissions) => Grant[],
  order: readonly string[],
  everyones = "",
): InheritedRole[] {
  if (!direct) return [];
  const strength = (role: string) => order.indexOf(role);
  const held = new Map(grantsIn(direct).map((grant) => [grant.node["@id"], strength(grant.role)]));
  held.set(direct.owner["@id"], Infinity);
  const roles = new Map<string, InheritedRole>();
  for (const { from, permissions } of above) {
    const owner: Grant = { node: permissions.owner, role: "manager", kind: "user" };
    for (const grant of [owner, ...grantsIn(permissions)]) {
      const id = grant.node["@id"];
      if (strength(grant.role) <= (held.get(id) ?? strength(everyones))) continue;
      held.set(id, strength(grant.role));
      roles.set(id, { ...grant, from });
    }
  }
  return [...roles.values()];
}
