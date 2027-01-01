import { ChangeDetectionStrategy, Component, ElementRef, computed, inject, input, linkedSignal, output, viewChild } from "@angular/core";
import { TranslatePipe } from "@ngx-translate/core";
import { type FilterOption, FilterOptions } from "./filter-options";
import { I18n } from "./i18n";
import { Icon } from "./icon";
import { type FilterValues, choiceLimit } from "./more-filters";

type Answers = FilterValues["answer"];

/**
 * Writes the answers to look for. Enter keeps one and makes room for the next, and the text in the box
 * counts as an answer without it. It is the last of `answers`, and may be empty.
 */
@Component({
  selector: "cedar-filter-answers",
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [FilterOptions, Icon, TranslatePipe],
  template: `
    <div class="answers">
      <label [for]="id">{{ heading() | translate }}</label>
      <div class="tokens">
        @for (answer of kept(); track $index) {
          <span class="token">
            <span class="name">{{ answer }}</span>
            <button
              type="button"
              [attr.aria-label]="'MoreFilters.RemoveAnswer' | translate: { answer }"
              (click)="remove($index)"
            >
              <cedar-icon name="x" size="small" />
            </button>
          </span>
        }
        <input
          #box
          data-first
          type="text"
          spellcheck="false"
          autocomplete="off"
          autocorrect="off"
          autocapitalize="off"
          writingsuggestions="false"
          [id]="id"
          [placeholder]="(kept().length ? 'MoreFilters.AddAnother' : 'MoreFilters.AddAnswer') | translate"
          [value]="typed()"
          [disabled]="kept().length >= limit"
          (input)="edit(box.value)"
          (keydown.enter)="enter($event)"
          (keydown.backspace)="back()"
        />
      </div>
    </div>
    @if (several()) {
      <cedar-filter-options
        [label]="'MoreFilters.Names.answer' | translate"
        [options]="matches()"
        [chosen]="[value()?.any ? 'any' : 'all']"
        (picked)="change({ any: $event === 'any' })"
      />
    }
    <hr class="rule" />
    <cedar-filter-options
      [label]="'MoreFilters.Names.answer' | translate"
      [options]="wholes()"
      [chosen]="value()?.whole ? ['whole'] : []"
      [multiple]="true"
      (picked)="change({ whole: !value()?.whole })"
    />
    <p class="hint">{{ "MoreFilters.AnswerHint" | translate }}</p>
  `,
  styleUrls: ["./filter-body.scss", "./filter-box.scss", "./filter-answers.scss"],
})
export class FilterAnswers {
  private static nextId = 0;
  readonly id = `filter-answers-${FilterAnswers.nextId++}`;
  readonly limit = choiceLimit;
  readonly value = input<Answers>();
  readonly changed = output<Answers>();
  readonly apply = output<void>();
  private readonly i18n = inject(I18n);
  private readonly box = viewChild.required<ElementRef<HTMLInputElement>>("box");
  /** What is chosen, which holds a choice from the moment it is made. */
  private readonly held = linkedSignal(() => this.value());
  readonly kept = computed(() => this.held()?.answers.slice(0, -1) ?? []);
  readonly typed = computed(() => this.held()?.answers.at(-1) ?? "");
  readonly several = computed(() => this.kept().length + (this.typed().trim() ? 1 : 0) > 1);
  readonly heading = computed(() => (this.several() ? "MoreFilters.ListsAnswers" : "MoreFilters.ListsAnswer"));
  readonly matches = computed((): FilterOption[] => {
    this.i18n.version();
    return [
      { value: "all", label: this.i18n.t("MoreFilters.AllOfThem") },
      { value: "any", label: this.i18n.t("MoreFilters.AnyOfThem") },
    ];
  });
  readonly wholes = computed((): FilterOption[] => {
    this.i18n.version();
    return [{ value: "whole", label: this.i18n.t("MoreFilters.WholeAnswer") }];
  });
  change(part: Partial<Answers>) {
    const answers = { answers: [""], any: false, whole: false, ...this.held(), ...part };
    this.held.set(answers);
    this.changed.emit(answers);
  }
  edit(text: string) {
    this.change({ answers: [...this.kept(), text] });
  }
  enter(event: Event) {
    if (event instanceof KeyboardEvent && event.isComposing) return;
    event.preventDefault();
    const text = this.typed().trim();
    if (!text) return this.apply.emit();
    this.change({ answers: [...new Set([...this.kept(), text]), ""] });
    // The next answer may be under way before the box is drawn empty.
    this.box().nativeElement.value = "";
  }
  /** Backspace in the empty box takes back the last answer kept. */
  back() {
    if (!this.box().nativeElement.value && this.kept().length) this.remove(this.kept().length - 1);
  }
  remove(index: number) {
    this.change({ answers: [...this.kept().filter((_, other) => other !== index), this.typed()] });
    this.box().nativeElement.focus();
  }
}
