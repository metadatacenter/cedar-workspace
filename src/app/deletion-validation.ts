import { nonempty, record } from "./access-validation";
import type { DeletionItem, DeletionPlan, DeletionOutcome } from "./folder-deletion-dialog";
import { collections, ResourceType } from "./resource";

const types = Object.keys(collections) as ResourceType[];
const count = (value: unknown): value is number =>
  Number.isSafeInteger(value) && (value as number) >= 0;
const counts = (value: unknown): value is Record<ResourceType, number> =>
  record(value) &&
  Object.keys(value).length === types.length &&
  types.every((type) => count(value[type]));
const total = (value: Record<ResourceType, number>) =>
  types.reduce((sum, type) => sum + value[type], 0);

/** Validate the server's complete, potentially redacted inventory before asking for consent. */
export function validDeletionPlan(
  value: unknown,
  root: string,
): value is DeletionPlan {
  if (
    !record(value) ||
    !nonempty(value.token) ||
    typeof value.allowed !== "boolean" ||
    !counts(value.counts) ||
    !Array.isArray(value.items) ||
    !value.items.length
  )
    return false;
  const items = value.items;
  const inventoryCounts = value.counts;
  const ids = new Map<string, DeletionItem>();
  const restrictedFolderDepths = new Set<number>();
  const actualCounts: Record<ResourceType, number> = {
    folder: 0,
    template: 0,
    element: 0,
    field: 0,
    instance: 0,
  };
  let restrictedItems = 0;
  let protectedFolders = 0;
  let templatesWithInstances = 0;
  let templatesWithOutsideInstances = 0;
  let instancesOutside = 0;
  for (const item of items) {
    if (
      !record(item) ||
      (item.id !== null && !nonempty(item.id)) ||
      (item.name !== null && typeof item.name !== "string") ||
      typeof item.type !== "string" ||
      !Object.hasOwn(collections, item.type) ||
      (item.parentId !== null && !nonempty(item.parentId)) ||
      !count(item.depth) ||
      typeof item.deletable !== "boolean" ||
      typeof item.protectedFolder !== "boolean" ||
      !count(item.instancesInside) ||
      !count(item.instancesOutside) ||
      (item.type !== "template" &&
        (item.instancesInside !== 0 || item.instancesOutside !== 0))
    )
      return false;
    const itemType = item.type as ResourceType;
    if (item.id !== null) {
      const id = item.id as string;
      if (ids.has(id)) return false;
      ids.set(id, item as unknown as DeletionItem);
    } else if (itemType === "folder") {
      restrictedFolderDepths.add(item.depth as number);
    }
    actualCounts[itemType]++;
    if (!item.deletable) restrictedItems++;
    if (item.protectedFolder) protectedFolders++;
    if (item.instancesInside + item.instancesOutside > 0) templatesWithInstances++;
    if (item.instancesOutside > 0) templatesWithOutsideInstances++;
    instancesOutside += item.instancesOutside;
    if (!Number.isSafeInteger(instancesOutside)) return false;
  }
  const start = ids.get(root);
  if (!start || start.type !== "folder" || start.parentId !== null)
    return false;
  for (const item of items) {
    if (item.depth < start.depth || item.depth - start.depth >= items.length)
      return false;
    if (item === start) continue;
    if (item.depth === start.depth) return false;
    if (item.parentId === null) {
      if (item.id !== null && !restrictedFolderDepths.has(item.depth - 1))
        return false;
    } else {
      const parent = ids.get(item.parentId);
      if (parent?.type !== "folder" || parent.depth !== item.depth - 1)
        return false;
    }
    if (item.instancesInside > inventoryCounts.instance) return false;
  }
  if (start.instancesInside > inventoryCounts.instance) return false;
  for (const type of types) {
    if (inventoryCounts[type] !== actualCounts[type]) return false;
  }
  return (
    value.restrictedItems === restrictedItems &&
    value.protectedFolders === protectedFolders &&
    value.templatesWithInstances === templatesWithInstances &&
    value.templatesWithOutsideInstances === templatesWithOutsideInstances &&
    count(value.instancesOutside) &&
    value.instancesOutside === instancesOutside &&
    value.allowed ===
      (restrictedItems === 0 &&
        protectedFolders === 0 &&
        instancesOutside === 0)
  );
}

export function validDeletionOutcome(
  value: unknown,
  plan: DeletionPlan,
): value is DeletionOutcome {
  if (
    !record(value) ||
    !["completed", "changed", "blocked", "stopped"].includes(
      value.status as string,
    ) ||
    !counts(value.deleted) ||
    !count(value.remaining) ||
    (value.code != null && typeof value.code !== "string")
  )
    return false;
  if (value.status === "changed" || value.status === "blocked")
    return total(value.deleted) === 0;
  const deleted = value.deleted;
  return (
    types.every((type) => deleted[type] <= plan.counts[type]) &&
    total(value.deleted) + value.remaining === total(plan.counts) &&
    (value.status !== "completed" || value.remaining === 0)
  );
}
