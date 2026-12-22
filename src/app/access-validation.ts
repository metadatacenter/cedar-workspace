import type { Permissions, Principal } from "./permissions-dialog";
import type { Resource } from "./resource";

export const record = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === "object" && !Array.isArray(value);
export const nonempty = (value: unknown): value is string =>
  typeof value === "string" && !!value.trim();
export function validPrincipal(value: unknown): value is Principal {
  return (
    record(value) &&
    nonempty(value["@id"]) &&
    ["schema:name", "firstName", "lastName"].every(
      (key) => value[key] == null || typeof value[key] === "string",
    ) &&
    (value.specialGroup == null ||
      typeof value.specialGroup === "boolean" ||
      nonempty(value.specialGroup))
  );
}
export function uniquePrincipals(value: unknown): value is Principal[] {
  if (!Array.isArray(value)) return false;
  const seen = new Set<string>();
  for (const item of value) {
    if (!validPrincipal(item) || seen.has(item["@id"])) return false;
    seen.add(item["@id"]);
  }
  return true;
}
/** `roles` are those a grant may hold, and `everyoneRoles` those the Everyone group may hold. */
export function validPermissions(
  value: unknown,
  groups: Principal[],
  roles = ["viewer", "editor", "manager"],
  everyoneRoles = ["viewer"],
): value is Permissions {
  if (
    !record(value) ||
    !validPrincipal(value.owner) ||
    !Array.isArray(value.userPermissions) ||
    !Array.isArray(value.groupPermissions)
  )
    return false;
  const specialGroupIds = new Set<string>();
  for (const group of groups) {
    if (group.specialGroup) specialGroupIds.add(group["@id"]);
  }
  const ids = new Set<string>();
  return [
    [value.userPermissions, "user"],
    [value.groupPermissions, "group"],
  ].every(([grants, kind]) =>
    (grants as unknown[]).every((grant) => {
      if (!record(grant)) return false;
      const node = grant[kind as string];
      if (
        !validPrincipal(node) ||
        ids.has(node["@id"]) ||
        !roles.includes(grant.role as string)
      )
        return false;
      ids.add(node["@id"]);
      const special =
        kind === "group" &&
        (node.specialGroup || specialGroupIds.has(node["@id"]));
      return !special || everyoneRoles.includes(grant.role as string);
    }),
  );
}
export function validAccessReport(
  value: unknown,
  resource: Resource,
): value is Resource {
  if (
    !record(value) ||
    value["@id"] !== resource["@id"] ||
    value.resourceType !== resource.resourceType
  )
    return false;
  const permissions = value.currentUserPermissions;
  return (
    record(permissions) &&
    ["capabilities", "availableActions"].every(
      (key) =>
        permissions[key] == null ||
        (Array.isArray(permissions[key]) && permissions[key].every(nonempty)),
    )
  );
}

/** Canonical identity/role rows, independent of response order. */
export const canonicalRows = (rows: unknown[][]) =>
  JSON.stringify(rows.map((row) => JSON.stringify(row)).sort());

/** Display extracts are deliberately excluded from mutation acknowledgements. */
export function samePermissions(
  actual: Permissions,
  expected: Permissions,
): boolean {
  const grants = (p: Permissions) =>
    canonicalRows([
      ...p.userPermissions.map((g) => ["user", g.user["@id"], g.role]),
      ...p.groupPermissions.map((g) => ["group", g.group["@id"], g.role]),
    ]);
  return (
    actual.owner["@id"] === expected.owner["@id"] &&
    grants(actual) === grants(expected)
  );
}
