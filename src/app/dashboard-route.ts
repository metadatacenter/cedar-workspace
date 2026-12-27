import type { CanDeactivateFn } from "@angular/router";
import type { Workspace } from "./workspace";

/**
 * Another folder, search, sort or page is another address on the same page, so the page is asked before
 * the listing changes and the item in its Info panel goes with it.
 */
export const leaveDashboard: CanDeactivateFn<Workspace> = (page, _route, from, to) =>
  page.mayLeave(
    from.root.queryParams,
    /^\/dashboard(?:[?#]|$)/.test(to.url) ? to.root.queryParams : null,
  );
