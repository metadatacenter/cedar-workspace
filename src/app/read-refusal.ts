import type { I18n } from "./i18n";
import { HttpError } from "./backend.service";

/** Whether the server refused a read because the person may not see what it asked for. */
const refusedForAccess = (error: unknown): boolean =>
  error instanceof HttpError && error.status === 403 && /^noReadAccessTo/.test(error.code ?? "");

/** Whether what a read asked for is gone or closed to the person, so what an earlier read showed of it no longer holds. */
export const outOfReach = (error: unknown): boolean =>
  error instanceof HttpError && (error.status === 403 || error.status === 404);

/**
 * Why a folder or an item could not be read. The server refuses in the terms of its permissions, so a
 * refusal for want of access takes `key`, which says it in the page's language. Any other failure keeps
 * the message it came with.
 */
export function readRefusal(error: unknown, i18n: Pick<I18n, "t">, key: string): string {
  if (refusedForAccess(error)) return i18n.t(key);
  return error instanceof Error ? error.message : String(error);
}
