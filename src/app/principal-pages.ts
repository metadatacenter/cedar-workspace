import type { Backend } from "./backend.service";

/**
 * The users every principal selector offers. The resource server pages its user list, 100 users a
 * page unless asked for up to 500, and the selectors read it all, one page after another.
 */
export const userDirectory = "/users?limit=500";

/**
 * The most pages a selector reads. At 500 users a page that is 100,000 users, more than any
 * deployment holds, so a server still naming a next page after that is answering wrongly.
 */
export const principalPageLimit = 200;

/** Keep the existing complete principal selectors while the REST collections are paged. */
export async function principalPages<T>(
  api: Pick<Backend, "request" | "config">,
  path: string,
  key: keyof T,
  invalidMessage: string,
  signal?: AbortSignal,
) {
  type Page = T & { paging?: { next?: string } };
  const read = (page: string) => api.request<Page>(page, "GET", undefined, undefined, signal);
  // A relative page goes to the resource server, as every request does, so a next page that names the
  // first one absolutely is recognised as that page.
  const address = (page: string) => {
    try {
      return new URL(
        page.startsWith("/") ? api.config.resourceRestAPI.replace(/\/$/, "") + page : page,
      ).href;
    } catch {
      throw new Error(invalidMessage);
    }
  };
  const first = await read(path);
  const items = first.data?.[key];
  // Let the caller's existing representation validator diagnose an invalid first page.
  if (!Array.isArray(items)) return first;
  const combined = [...items];
  const visited = new Set([address(path)]);
  let next = first.data.paging?.next;
  while (next) {
    if (visited.has(address(next)) || visited.size >= principalPageLimit)
      throw new Error(invalidMessage);
    visited.add(address(next));
    const page = await read(next);
    const rows = page.data?.[key];
    if (!Array.isArray(rows)) throw new Error(invalidMessage);
    combined.push(...rows);
    next = page.data.paging?.next;
  }
  return { ...first, data: { ...first.data, [key]: combined } };
}
