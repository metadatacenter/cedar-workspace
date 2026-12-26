import { nonempty, record } from "./access-validation";

/** A category as a report names it. */
export interface Category {
  "@id": string;
  "schema:name": string;
}
/** A category in the tree, with what the current user may do with it. */
export interface CategoryNode extends Category {
  "schema:description"?: string | null;
  children: CategoryNode[];
  currentUserPermissions: { capabilities: string[]; role?: string | null; owner?: boolean };
}
/** A category found in the tree, with the path from the root to it. */
export interface PlacedCategory {
  node: CategoryNode;
  path: CategoryNode[];
}
/** A category with its path, which is how a person tells it from its namesakes. */
export interface CategoryLabel {
  id: string;
  label: string;
}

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
    const { children, currentUserPermissions: rights } = node as Partial<CategoryNode>;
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

/** An artifact's categories, each named by its path, in the order of those names. */
export const categoryLabels = (paths: Category[][], language: string): CategoryLabel[] =>
  paths
    .flatMap((path) => {
      const last = path.at(-1);
      return last ? [{ id: last["@id"], label: categoryPath(path) }] : [];
    })
    .sort((a, b) => a.label.localeCompare(b.label, language, { numeric: true }));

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
/** A text as a search compares it, without its case or accents. */
export const folded = (text: string, language: string) =>
  text.toLocaleLowerCase(language).normalize("NFD").replace(/\p{M}/gu, "");
/** The categories a search finds, and those together with every category above one. */
export interface CategorySearch {
  matches: ReadonlySet<string>;
  shown: ReadonlySet<string>;
}
/** Search the categories beneath the internal root by name, or nothing when no text is given. */
export function searchCategories(root: CategoryNode, text: string, language: string): CategorySearch | null {
  const query = folded(text.trim(), language);
  if (!query) return null;
  const matches = new Set<string>();
  const shown = new Set<string>();
  const holds = (node: CategoryNode): boolean => {
    const id = node["@id"];
    let found = folded(node["schema:name"], language).includes(query);
    if (found) matches.add(id);
    for (const child of node.children) if (holds(child)) found = true;
    if (found) shown.add(id);
    return found;
  };
  root.children.forEach(holds);
  return { matches, shown };
}
/** Whether a search lets a person reach a category: it is shown, or lies within one that matches. */
export const searchReaches = ({ matches, shown }: CategorySearch, { node, path }: PlacedCategory) =>
  shown.has(node["@id"]) || path.some((above) => matches.has(above["@id"]));
export const mayWith = (node: CategoryNode | undefined, capability: string) =>
  !!node?.currentUserPermissions.capabilities.includes(capability);
