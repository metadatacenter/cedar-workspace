import type { I18n } from "./i18n";

/** The names the built-in group goes by. The server refuses them for a new group, but one made earlier keeps its name. */
const builtInNames = ["everybody", "everyone", "mindenki"];

/** A group's name where groups are chosen or listed, which says when a group only looks like the built-in one. */
export const groupLabel = (name: string, builtIn: boolean, i18n: Pick<I18n, "t">) =>
  !builtIn && builtInNames.includes(name.trim().toLowerCase())
    ? i18n.t("Common.NotBuiltIn", { name: name.trim() })
    : name;
