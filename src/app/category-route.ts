import type { CanDeactivateFn } from "@angular/router";
import type { Categories } from "./categories";

/** The category an address on the Categories page names. */
export const CATEGORY_PARAM = "categoryId";

/** Another category is another address on the same page, so the page is asked before either is left. */
export const leaveCategories: CanDeactivateFn<Categories> = (page, _route, _from, to) =>
  page.mayLeave(!/^\/categories(?:[?#]|$)/.test(to.url));
