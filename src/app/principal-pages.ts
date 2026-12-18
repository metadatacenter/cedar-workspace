import type { Backend } from "./backend.service";

/**
 * The users every principal selector offers. The resource server pages its user list, 100 users a
 * page unless asked for up to 500, and the selectors read it all, one page after another.
 */
export const userDirectory = "/users?limit=500";

/**
 * The groups every principal selector and the groups page offer. The group server pages its list
 * 100 groups a page unless asked for up to 500, and callers read it all, one page after another.
 */
export function groupDirectory(config: Pick<Backend["config"], "groupRestAPI">) {
  return config.groupRestAPI.replace(/\/$/, "") + "/groups?limit=500";
}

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
  const firstAddress = (() => {
    try {
      return new URL(
        path.startsWith("/") ? api.config.resourceRestAPI.replace(/\/$/, "") + path : path,
      );
    } catch {
      throw new Error(invalidMessage);
    }
  })();
  // Every later page must stay on the origin the first page was asked from, so a scheme downgrade
  // (http:// from an https:// origin) or cross-origin link is refused before any request is sent.
  const address = (page: string) => {
    try {
      const resolved = new URL(page, firstAddress);
      if (resolved.origin !== firstAddress.origin) throw new Error(invalidMessage);
      return resolved.href;
    } catch {
      throw new Error(invalidMessage);
    }
  };
  const first = await read(path);
  const items = first.data?.[key];
  // Let the caller's existing representation validator diagnose an invalid first page.
  if (!Array.isArray(items)) return first;
  const combined = [...items];
  const visited = new Set([firstAddress.href]);
  let next = first.data.paging?.next;
  while (next) {
    const resolved = address(next);
    if (visited.has(resolved) || visited.size >= principalPageLimit)
      throw new Error(invalidMessage);
    visited.add(resolved);
    const target = !path.startsWith("/") && next.startsWith("/") ? resolved : next;
    const page = await read(target);
    const rows = page.data?.[key];
    if (!Array.isArray(rows)) throw new Error(invalidMessage);
    combined.push(...rows);
    next = page.data.paging?.next;
  }
  return { ...first, data: { ...first.data, [key]: combined } };
}
