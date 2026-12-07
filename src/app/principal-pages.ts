import type { Backend } from "./backend.service";

/**
 * The users every principal selector offers. The resource server pages its user list, 100 users a
 * page unless asked for up to 500, and the selectors read it all, one page after another.
 */
export const userDirectory = "/users?limit=500";

/** Keep the existing complete principal selectors while the REST collections are paged. */
export async function principalPages<T>(
  api: Pick<Backend, "request">,
  path: string,
  key: keyof T,
  invalidMessage: string,
) {
  type Page = T & { paging?: { next?: string } };
  const first = await api.request<Page>(path);
  const items = first.data?.[key];
  // Let the caller's existing representation validator diagnose an invalid first page.
  if (!Array.isArray(items)) return first;
  const combined = [...items];
  const visited = new Set([path]);
  let next = first.data.paging?.next;
  while (next) {
    if (visited.has(next)) throw new Error(invalidMessage);
    visited.add(next);
    const page = await api.request<Page>(next);
    const rows = page.data?.[key];
    if (!Array.isArray(rows)) throw new Error(invalidMessage);
    combined.push(...rows);
    next = page.data.paging?.next;
  }
  return { ...first, data: { ...first.data, [key]: combined } };
}
