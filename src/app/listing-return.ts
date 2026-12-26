const key = "cedar.workspace.listing";

/**
 * Keep the address of the listing a person leaves, so that the Workspace link on another page leads
 * back to it. The browser keeps it for as long as the tab is open.
 */
export function leaveListing(address: string): void {
  try {
    const { pathname, search } = new URL(address, location.origin);
    sessionStorage.setItem(key, pathname + search);
  } catch {
    // Without storage, the link leads to the home folder.
  }
}
/** The listing last left in this tab, or the home folder. */
export function listingAddress(): string {
  try {
    const kept = sessionStorage.getItem(key);
    if (kept && /^\/dashboard(?:\?|$)/.test(kept)) return kept;
  } catch {
    // As above.
  }
  return "/dashboard";
}
/** Signing out forgets it, since the next person may not see the same folder. */
export function forgetListing(): void {
  try {
    sessionStorage.removeItem(key);
  } catch {
    // Nothing was kept.
  }
}
