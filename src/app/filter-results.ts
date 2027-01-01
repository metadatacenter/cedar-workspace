import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  computed,
  effect,
  inject,
  input,
  output,
  signal,
  untracked,
} from "@angular/core";
import { TranslatePipe } from "@ngx-translate/core";
import { type FilterOption, FilterOptions } from "./filter-options";
import { searchDelay } from "./group-picker";
import { StatusRegion } from "./status-region";

/** What a search for choices found, and whether more match than it returned. */
export interface Found {
  options: FilterOption[];
  more: boolean;
}
export type FindChoices = (text: string, signal: AbortSignal) => Promise<Found>;

/**
 * The choices the server finds for the text typed. Before any text it lists the first of them all,
 * beneath the ones already chosen.
 */
@Component({
  selector: "cedar-filter-results",
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [FilterOptions, StatusRegion, TranslatePipe],
  template: `
    <cedar-status [text]="state() === 'found' && !options().length ? none() : ''" />
    @if (options().length) {
      <cedar-filter-options
        [label]="label()"
        [options]="options()"
        [chosen]="chosen()"
        [multiple]="multiple()"
        [full]="full()"
        (picked)="picked.emit($event)"
      />
    }
    @if (state() === "failed") {
      <p class="error" role="alert">{{ problem() }}</p>
    } @else if (state() === "searching" && !options().length) {
      <p class="hint">{{ "Common.Loading" | translate }}</p>
    } @else if (!options().length) {
      <p class="hint" aria-hidden="true">{{ none() }}</p>
    } @else if (found().more) {
      <p class="hint">{{ "MoreFilters.MoreMatches" | translate }}</p>
    }
  `,
  styleUrl: "./filter-body.scss",
  host: { class: "list" },
})
export class FilterResults {
  readonly label = input.required<string>();
  /** What is said when nothing matches. */
  readonly none = input.required<string>();
  readonly text = input.required<string>();
  readonly find = input.required<FindChoices>();
  readonly chosen = input.required<readonly string[]>();
  /** A chosen value as a choice, for one the search did not return. */
  readonly named = input.required<(value: string) => FilterOption>();
  readonly multiple = input(false);
  readonly full = input(false);
  readonly picked = output<string>();
  readonly state = signal<"searching" | "found" | "failed">("searching");
  readonly problem = signal("");
  readonly found = signal<Found>({ options: [], more: false });
  /** The choices made before the list on show was asked for. One made in the list keeps its place there. */
  private readonly lead = signal<readonly string[]>([]);
  readonly options = computed(() => {
    const { options } = this.found();
    const lead = this.lead();
    return [
      ...lead.map((value) => options.find((option) => option.value === value) ?? this.named()(value)),
      ...options.filter((option) => !lead.includes(option.value)),
    ];
  });
  private running?: AbortController;
  private wait?: ReturnType<typeof setTimeout>;
  private first = true;

  constructor() {
    effect(() => {
      const text = this.text().trim();
      const find = this.find();
      untracked(() => this.search(text, find));
    });
    inject(DestroyRef).onDestroy(() => this.stop());
  }
  private stop() {
    clearTimeout(this.wait);
    this.running?.abort();
  }
  private search(text: string, find: FindChoices) {
    this.stop();
    const { signal } = (this.running = new AbortController());
    this.state.set("searching");
    const run = async () => {
      try {
        const found = await find(text, signal);
        if (signal.aborted) return;
        this.found.set(found);
        this.lead.set(text ? [] : this.chosen());
        this.state.set("found");
      } catch (e) {
        if (signal.aborted) return;
        this.found.set({ options: [], more: false });
        this.lead.set(text ? [] : this.chosen());
        this.problem.set(e instanceof Error ? e.message : String(e));
        this.state.set("failed");
      }
    };
    // The first list is asked for as the popover opens, and the next once typing pauses.
    if (this.first) void run();
    else this.wait = setTimeout(() => void run(), searchDelay);
    this.first = false;
  }
}
