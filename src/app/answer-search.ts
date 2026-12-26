/** What the query syntax gives a meaning: field names, grouping, wildcards, escapes, operators, and answer searches. */
const syntax = /["():*?\\]|&&|\|\||(?:^|\s)(?:[-+!]|\[[pP][vV]\]|(?:AND|OR|NOT)(?=\s|$))/;

/**
 * The search for the value constraints and fields whose listed answers contain the text of `search`,
 * or nothing when `search` holds no text or already uses the query syntax. A search that is one quoted
 * phrase is text as well.
 */
export function answerSearch(search: string | null): string | undefined {
  const typed = search?.trim() ?? "";
  const text = /^"([^"\\]*)"$/.exec(typed)?.[1]?.trim() ?? (syntax.test(typed) ? "" : typed);
  return /[\p{L}\p{N}]/u.test(text) ? `[pv]"${text}"` : undefined;
}
