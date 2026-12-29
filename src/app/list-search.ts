import { computed, signal } from "@angular/core";
import { nameMatches } from "./folded";
import type { I18n } from "./i18n";

/** A list of people longer than this offers a search of its own. */
export const listSearchThreshold = 10;

/** The search of a list of people and groups by name, offered once the list is long. */
export class ListSearch {
  readonly query = signal("");
  /** Whether the search is offered. One in use stays, however short the list becomes. */
  readonly offered = computed(() => this.names().length > listSearchThreshold || !!this.query());
  /** How many of the list's names the search shows, or nothing when it shows them all. */
  readonly count = computed(() => {
    this.i18n.version();
    const names = this.names();
    if (!this.query().trim()) return "";
    const shown = names.filter((name) => this.shows(name)).length;
    return this.i18n.t("Common.ShownOf", { shown, count: names.length });
  });
  readonly nothing = computed(() => !!this.query().trim() && !this.names().some((name) => this.shows(name)));

  /** `names` is every name on the list, as the list shows it. */
  constructor(
    private readonly names: () => readonly string[],
    private readonly i18n: Pick<I18n, "t" | "version" | "language">,
  ) {}

  shows(name: string) {
    const text = this.query().trim();
    return !text || nameMatches(name, text, this.i18n.language);
  }
  /** End a search that hides someone the page is about to show. */
  reveal(name: string) {
    if (!this.shows(name)) this.query.set("");
  }
}
