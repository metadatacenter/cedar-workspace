import { uniquePrincipals } from "./access-validation";
import type { Backend } from "./backend.service";
import type { Principal } from "./permissions-dialog";

/**
 * The groups every principal selector and the groups page offer. The group server pages its list
 * 100 groups a page unless asked for up to 500, and callers read it all, one page after another.
 */
export function groupDirectory(config: Pick<Backend["config"], "groupRestAPI">) {
  return config.groupRestAPI.replace(/\/$/, "") + "/groups?limit=500";
}

/**
 * The most pages one read follows. That is more than any deployment's groups or matching users fill,
 * so a server still naming a next page after that is answering wrongly.
 */
export const principalPageLimit = 200;

/**
 * The pages of a principal collection, each read when it is asked for. The first page is yielded
 * even when it is not a page of `key`, so that the caller can diagnose it, and ends the walk.
 */
async function* directoryPages<T>(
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
  yield first;
  if (!Array.isArray(first.data?.[key])) return;
  const visited = new Set([firstAddress.href]);
  let next = first.data.paging?.next;
  while (next) {
    const resolved = address(next);
    if (visited.has(resolved) || visited.size >= principalPageLimit)
      throw new Error(invalidMessage);
    visited.add(resolved);
    const target = !path.startsWith("/") && next.startsWith("/") ? resolved : next;
    const page = await read(target);
    if (!Array.isArray(page.data?.[key])) throw new Error(invalidMessage);
    yield page;
    next = page.data.paging?.next;
  }
}

/** Read a whole principal collection, one page after another. */
export async function principalPages<T>(
  api: Pick<Backend, "request" | "config">,
  path: string,
  key: keyof T,
  invalidMessage: string,
  signal?: AbortSignal,
) {
  const pages = directoryPages<T>(api, path, key, invalidMessage, signal);
  const first = (await pages.next()).value!;
  const items = first.data?.[key];
  // Let the caller's existing representation validator diagnose an invalid first page.
  if (!Array.isArray(items)) return first;
  const combined = [...items];
  for await (const page of pages) combined.push(...(page.data[key] as unknown[]));
  return { ...first, data: { ...first.data, [key]: combined } };
}

/**
 * The users whose name contains `text` and whom `accept` admits. The server pages the matches in
 * name order. Reading stops once a page brings the number admitted to `wanted`, or the matches run
 * out, so users a caller leaves out never hide the ones after them.
 */
export async function usersNamed<T extends Principal>(
  api: Pick<Backend, "request" | "config">,
  text: string,
  accept: (user: T) => boolean,
  wanted: number,
  invalidMessage: string,
  signal?: AbortSignal,
) {
  const found = new Map<string, T>();
  const path = "/users?limit=50&q=" + encodeURIComponent(text);
  for await (const page of directoryPages<{ users: T[] }>(api, path, "users", invalidMessage, signal)) {
    const users = page.data?.users;
    if (!uniquePrincipals(users)) throw new Error(invalidMessage);
    for (const user of users) if (accept(user)) found.set(user["@id"], user);
    if (found.size >= wanted) break;
  }
  return [...found.values()];
}
