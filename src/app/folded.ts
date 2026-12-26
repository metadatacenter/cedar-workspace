/** A text as a search compares it, without its case or accents. */
export const folded = (text: string, language: string) =>
  text.toLocaleLowerCase(language).normalize("NFD").replace(/\p{M}/gu, "");

/**
 * Says why someone the text matches is not offered, for a picker whose page leaves out those it
 * already lists. `one` words it for a single match and `all` for several.
 */
export const alreadyListed =
  (names: readonly string[], language: string, one: (name: string) => string, all: () => string) =>
  (text: string) => {
    const query = folded(text.trim(), language);
    const matches = names.filter((name) => folded(name, language).includes(query));
    if (matches.length > 1) return all();
    return matches[0] ? one(matches[0]) : "";
  };
