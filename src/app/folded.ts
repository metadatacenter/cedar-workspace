/** A text as a search compares it, without its case or accents. */
export const folded = (text: string, language: string) =>
  text.toLocaleLowerCase(language).normalize("NFD").replace(/\p{M}/gu, "");

/**
 * Whether a name holds a text, or has a word beginning with each word of the text, in any order. Neither
 * case nor accents matter. The server finds users by the same rule.
 */
export function nameMatches(name: string, text: string, language: string): boolean {
  const own = folded(name, language);
  const sought = folded(text.trim(), language);
  if (own.includes(sought)) return true;
  const words = sought.split(/[\s,]+/).filter(Boolean);
  const begins = (word: string) => own.startsWith(word) || [" ", "-", "'"].some((before) => own.includes(before + word));
  return words.length > 1 && words.every(begins);
}

/**
 * Says why someone the text matches is not offered, for a picker whose page leaves out those it
 * already lists. `one` words it for a single match and `all` for several.
 */
export const alreadyListed =
  (names: readonly string[], language: string, one: (name: string) => string, all: () => string) =>
  (text: string) => {
    const matches = names.filter((name) => nameMatches(name, text, language));
    if (matches.length > 1) return all();
    return matches[0] ? one(matches[0]) : "";
  };
