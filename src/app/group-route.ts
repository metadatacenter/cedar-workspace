import type { CanDeactivateFn } from "@angular/router";
import type { Groups } from "./groups";

/** The group an address on the Groups page names. */
export const GROUP_PARAM = "groupId";

/** The tab an address on the Groups page names. Manage groups, the first, goes without one. */
export const TAB_PARAM = "tab";

/** Another group is another address on the same page, so the page is asked before either is left. */
export const leaveGroups: CanDeactivateFn<Groups> = (page, _route, _from, to) =>
  page.mayLeave(/^\/groups(?:[?#]|$)/.test(to.url) ? (to.root.queryParamMap.get(GROUP_PARAM) ?? "") : null);
