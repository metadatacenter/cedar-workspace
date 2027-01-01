import { groupLabel } from "./group-label";
import type { I18n } from "./i18n";

/** A person or a group that can be given a role. */
export interface Principal {
  "@id": string;
  "schema:name"?: string;
  firstName?: string;
  lastName?: string;
  specialGroup?: boolean | string;
  /** Given for a person on a permissions list, and not for one a search finds. */
  email?: string | null;
  /** Set on a group read from the group list, the only place that says which group is built in. */
  listed?: boolean;
}
export const principalName = (p: Principal, i18n: Pick<I18n, "t">) =>
  p.specialGroup
    ? i18n.t("Common.Everyone")
    : (p["schema:name"] && (p.listed ? groupLabel(p["schema:name"], false, i18n) : p["schema:name"])) ||
      [p.firstName, p.lastName].filter(Boolean).join(" ") ||
      i18n.t("Common.UnnamedUser");
