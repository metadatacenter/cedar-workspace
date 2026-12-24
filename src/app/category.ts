import { nonempty, record } from "./access-validation";
import type { Resource } from "./resource";

/** A category as a report names it. */
export interface Category {
  "@id": string;
  "schema:name": string;
}
/** A category in the tree, with what the current user may do with it. */
export interface CategoryNode extends Category {
  "schema:description"?: string | null;
  attachable?: boolean;
  children: CategoryNode[];
  currentUserPermissions: { capabilities: string[]; role?: string | null; owner?: boolean };
}
/** A category found in the tree, with the path from the root to it. */
export interface PlacedCategory {
  node: CategoryNode;
  path: CategoryNode[];
}
/** A category below the root, with its path, which is how a person tells it from its namesakes. */
export interface CategoryChoice {
  id: string;
  label: string;
  capabilities: string[];
  attachable: boolean;
  /** Every ancestor below the internal root, used to prevent attaching an ancestor of an attached category. */
  ancestorIds: string[];
}

/** Every artifact can have categories. Folders have none. */
export const categorized = (r: Resource) => r.resourceType !== "folder";

/** A category can be attached unless the server marks attachable false. */
export const isAttachable = (node: CategoryNode | undefined) => !!node && node.attachable !== false;

const category = (value: unknown): value is Category =>
  record(value) && nonempty(value["@id"]) && nonempty(value["schema:name"]);

/** A report's categories: for each one, the path from the root category to it. */
export const validCategoryPaths = (value: unknown): value is Category[][] =>
  Array.isArray(value) &&
  value.every((path) => Array.isArray(path) && path.length > 0 && path.every(category));

export function validCategoryTree(value: unknown): value is CategoryNode {
  const seen = new Set<string>();
  const pending: unknown[] = [value];
  while (pending.length) {
    const node = pending.pop();
    if (!category(node) || seen.has(node["@id"])) return false;
    seen.add(node["@id"]);
    const { children, currentUserPermissions: rights, attachable } = node as Partial<CategoryNode>;
    if (attachable !== undefined && typeof attachable !== "boolean") return false;
    if (
      !Array.isArray(children) ||
      !record(rights) ||
      !Array.isArray(rights["capabilities"]) ||
      !rights["capabilities"].every(nonempty)
    )
      return false;
    for (const child of children) pending.push(child);
  }
  return true;
}

/** The internal root holds every top-level root and says nothing of any one, so a path is shown without it. */
export const categoryPath = (path: Category[]) =>
  path
    .slice(1)
    .map((c) => c["schema:name"])
    .join(" / ");

/** Every category below the internal root, each listed after its parent, with siblings in name order. */
export function categoryChoices(root: CategoryNode, language: string): CategoryChoice[] {
  const order = new Intl.Collator(language, { numeric: true, sensitivity: "base" });
  const choices: CategoryChoice[] = [];
  const add = (parent: CategoryNode, path: Category[]) => {
    const children = [...parent.children].sort((a, b) =>
      order.compare(a["schema:name"], b["schema:name"]),
    );
    for (const child of children) {
      const own = [...path, child];
      choices.push({
        id: child["@id"],
        label: categoryPath(own),
        capabilities: child.currentUserPermissions.capabilities,
        attachable: isAttachable(child),
        ancestorIds: path.slice(1).map((c) => c["@id"]),
      });
      add(child, own);
    }
  };
  add(root, [root]);
  return choices;
}

export function findCategory(root: CategoryNode, id: string): PlacedCategory | undefined {
  const pending: CategoryNode[][] = [[root]];
  while (pending.length) {
    const path = pending.pop()!;
    const node = path.at(-1)!;
    if (node["@id"] === id) return { node, path };
    for (const child of node.children) pending.push([...path, child]);
  }
  return undefined;
}
export const mayWith = (node: CategoryNode | undefined, capability: string) =>
  !!node?.currentUserPermissions.capabilities.includes(capability);
