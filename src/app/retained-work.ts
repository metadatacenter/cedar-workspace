/**
 * A tab keeps two kinds of work in its session storage, so that a reload or a new sign-in can take
 * them up: a metadata editor's draft, and the identity and values a dialog action was sent with. Each
 * entry is stored under its kind's prefix and the scope of the page or action that wrote it.
 */
export const metadataDraftPrefix = "cedar.metadata.draft:";
export const actionJournalPrefix = "cedar.action.journal:";

/**
 * Remove every retained draft and action from `storage`. A person who signs out leaves nothing behind
 * in the tab for the next person to read.
 */
export function forgetRetainedWork(storage: Storage): void {
  const keys: string[] = [];
  for (let index = 0; index < storage.length; index++) {
    const key = storage.key(index);
    if (key?.startsWith(metadataDraftPrefix) || key?.startsWith(actionJournalPrefix))
      keys.push(key);
  }
  for (const key of keys) storage.removeItem(key);
}
