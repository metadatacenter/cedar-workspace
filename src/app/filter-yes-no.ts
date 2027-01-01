import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  Injector,
  afterNextRender,
  computed,
  effect,
  inject,
  input,
  linkedSignal,
  output,
  signal,
  untracked,
} from "@angular/core";
import { TranslatePipe } from "@ngx-translate/core";
import { FilterDirectory } from "./filter-directory";
import { Icon } from "./icon";
import { type FilterValues, type YesNoAnswer, yesNoAnswers, yesNoLimit } from "./more-filters";
import { pathName } from "./yes-no-fields";

/** Chooses an answer for each Yes/No field of the template the Template filter names. */
@Component({
  selector: "cedar-filter-yes-no",
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [Icon, TranslatePipe],
  template: `
    <div class="heading">{{ "MoreFilters.YesNoFields" | translate: { template: name() } }}</div>
    @for (row of rows(); track row.path) {
      <label class="choice">
        <span class="name">{{ row.names.join(" › ") }}</span>
        <span class="select">
          <select
            #select
            [class.any]="!answer(row.path)"
            [disabled]="!answer(row.path) && value().length >= limit"
            (change)="choose(row.path, select.value)"
          >
            <option value="" [selected]="!answer(row.path)">{{ "MoreFilters.Any" | translate }}</option>
            @for (known of answers; track known) {
              <option [value]="known" [selected]="answer(row.path) === known">
                {{ "MoreFilters.Answers." + known | translate }}
              </option>
            }
          </select>
          <cedar-icon name="chevron-down" size="small" />
        </span>
      </label>
    }
    @if (problem()) {
      <p class="error" role="alert">{{ problem() }}</p>
    } @else if (!fields()) {
      <p class="hint">{{ "Common.Loading" | translate }}</p>
    } @else if (!rows().length) {
      <p class="hint">{{ "MoreFilters.NoYesNoFields" | translate }}</p>
    } @else {
      <p class="hint">{{ "MoreFilters.YesNoHint" | translate }}</p>
    }
  `,
  styleUrls: ["./filter-body.scss", "./filter-yes-no.scss"],
})
export class FilterYesNo {
  readonly template = input.required<string>();
  readonly value = input.required<FilterValues["yesNo"]>();
  readonly changed = output<FilterValues["yesNo"]>();
  /** Said once the fields are drawn, which a template first has to be read for. */
  readonly drawn = output<void>();
  readonly answers = yesNoAnswers;
  readonly limit = yesNoLimit;
  readonly problem = signal("");
  /** What is chosen, which holds a choice from the moment it is made. */
  private readonly held = linkedSignal(() => this.value());
  private readonly directory = inject(FilterDirectory);
  readonly name = computed(() => this.directory.name("template", this.template()));
  readonly fields = computed(() => this.directory.yesNoFields(this.template()));
  /** The template's fields, and any the address names that the template does not hold. */
  readonly rows = computed(() => {
    const fields = this.fields() ?? [];
    const others = this.initial().filter(({ path }) => !fields.some((field) => field.path === path));
    return [...fields, ...others.map(({ path }) => ({ path, names: [pathName(path)] }))];
  });
  private readonly initial = signal<FilterValues["yesNo"]>([]);

  constructor() {
    const injector = inject(Injector);
    effect(() => {
      if (this.fields()) afterNextRender(() => this.drawn.emit(), { injector });
    });
    const reading = new AbortController();
    inject(DestroyRef).onDestroy(() => reading.abort());
    effect(() => {
      const template = this.template();
      untracked(() => {
        this.initial.set(this.value());
        this.directory.yesNo(template, reading.signal).catch((e: unknown) => {
          if (!reading.signal.aborted) this.problem.set(e instanceof Error ? e.message : String(e));
        });
      });
    });
  }
  answer(path: string): YesNoAnswer | undefined {
    return this.value().find((field) => field.path === path)?.answer;
  }
  choose(path: string, chosen: string) {
    const answer = this.answers.find((known) => known === chosen);
    const set = new Map(this.held().map((field) => [field.path, field.answer]));
    if (answer) set.set(path, answer);
    else set.delete(path);
    // The fields stand in the template's order, however they were answered.
    const fields = this.rows().flatMap(({ path }) => {
      const given = set.get(path);
      return given ? [{ path, answer: given }] : [];
    });
    this.held.set(fields);
    this.changed.emit(fields);
  }
}
