import {
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  Injector,
  Input,
  Output,
  EventEmitter,
  OnChanges,
  SimpleChanges,
  OnDestroy,
  afterNextRender,
  effect,
  inject,
  signal,
  viewChild,
} from "@angular/core";
import { FormsModule, NgModel } from "@angular/forms";
import { TranslatePipe } from "@ngx-translate/core";
import { I18n } from "./i18n";
import { StatusRegion } from "./status-region";

export interface PickerOption {
  id: string;
  label: string;
}
/** Finds the options whose label contains the text. The signal aborts once the answer is not needed. */
export type FindOptions = (text: string, signal: AbortSignal) => Promise<PickerOption[]>;

/** The most options a picker lists. */
export const pickerOptionLimit = 10;

/** How long typing must pause before a search is sent. */
export const searchDelay = 200;

@Component({
  selector: "cedar-group-picker",
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [FormsModule, TranslatePipe, StatusRegion],
  template: `
    <cedar-status
      [text]="
        open && query.trim() && !matches.length && lookup() === 'settled'
          ? nothingOffered || ('GroupPicker.NoMatches' | translate)
          : ''
      "
    />
    @if (!labelledBy) {
      <label [for]="id + '-input'">{{ label }}</label>
    }
    <input
      spellcheck="false"
      autocorrect="off"
      autocapitalize="off"
      writingsuggestions="false"
      [id]="id + '-input'"
      type="text"
      role="combobox"
      [attr.aria-labelledby]="labelledBy || null"
      autocomplete="off"
      [attr.aria-expanded]="open && matches.length > 0"
      [attr.aria-controls]="open && matches.length ? id + '-options' : null"
      [attr.aria-activedescendant]="
        open && matches.length ? id + '-option-' + active : null
      "
      aria-autocomplete="list"
      [placeholder]="placeholder"
      [disabled]="disabled"
      [ngModel]="query"
      (ngModelChange)="search($event)"
      (keydown)="key($event)"
      (focus)="focused()"
      (blur)="blurred()"
    />
    @if (open && matches.length) {
      <div
        #popup
        class="options"
        role="listbox"
        [attr.aria-label]="label"
        [id]="id + '-options'"
        (mousedown)="$event.preventDefault()"
      >
        @for (option of matches; track option.id; let i = $index) {
          <button
            type="button"
            tabindex="-1"
            role="option"
            [id]="id + '-option-' + i"
            [attr.aria-selected]="i === active"
            [class.active]="i === active"
            (pointermove)="point(i)"
            (mousedown)="$event.preventDefault()"
            (click)="choose(option)"
          >
            {{ option.label }}
          </button>
        }
      </div>
    } @else if (open && query.trim() && lookup() === 'settled') {
      <p #popup class="options">{{ nothingOffered || ("GroupPicker.NoMatches" | translate) }}</p>
    }
  `,
  styleUrl: "./group-picker.scss",
  styles: [
    `
      :host {
        display: block;
        position: relative;
      }
      input {
        display: block;
        width: 100%;
        height: var(--cedar-control-height-default);
        min-height: 0;
        padding: var(--cedar-space-1) var(--cedar-space-3);
        border-color: var(--cedar-control-border-default);
      }
      input::placeholder {
        color: var(--cedar-text-muted);
      }
      .options {
        position: absolute;
        z-index: var(--cedar-layer-menu);
        top: 100%;
        left: 0;
        min-width: 160px;
        width: 100%;
        max-width: 100%;
        padding: var(--cedar-space-1) 0;
        background: var(--cedar-surface-raised);
        border: 1px solid var(--cedar-border-rule);
        border-radius: var(--cedar-radius);
        box-shadow: var(--cedar-shadow-overlay);
        scroll-margin-block-end: var(--cedar-space-2);
      }
      p.options {
        margin: 0;
        padding: var(--cedar-space-2) var(--cedar-space-3);
        color: var(--cedar-text-muted);
      }
      button {
        display: block;
        width: 100%;
        min-height: var(--cedar-control-height-default);
        padding: var(--cedar-space-2) var(--cedar-space-3);
        border-radius: 0;
        text-align: left;
        color: var(--cedar-text-primary);
      }
      button:hover:not(:disabled):not([aria-disabled="true"]) {
        color: var(--cedar-text-primary);
        background: transparent;
      }
      button.active,
      button.active:hover:not(:disabled):not([aria-disabled="true"]) {
        color: var(--cedar-text-primary);
        background: var(--cedar-surface-selected);
      }
    `,
  ],
})
export class GroupPicker implements OnChanges, OnDestroy {
  @Input() id = "";
  @Input() label = "";
  @Input() labelledBy = "";
  @Input() placeholder = "";
  @Input() options: PickerOption[] = [];
  /** Finds more options as the person types, for a list too long to be given whole in `options`. */
  @Input() find?: FindOptions;
  /** Says why someone the text matches is not offered, or nothing when nobody is left out. */
  @Input() leftOut?: (text: string) => string;
  @Input() value = "";
  @Input() clearOnPick = false;
  @Input() disabled = false;
  @Output() valueChange = new EventEmitter<string>();
  @Output() picked = new EventEmitter<string>();
  /** Why the last search failed, or nothing once another begins. */
  @Output() failed = new EventEmitter<string>();
  query = "";
  private readonly inputModel = viewChild(NgModel);
  /** The options, or what is said in their place. */
  private readonly popup = viewChild<ElementRef<HTMLElement>>("popup");
  open = false;
  active = 0;
  private readonly i18n = inject(I18n);
  /** What the last completed search found. */
  private readonly found = signal<PickerOption[]>([]);
  /** Whether the matches are complete for the query. "No matches" is said only when they are. */
  readonly lookup = signal<"settled" | "searching" | "failed">("settled");
  /** Whether the person moved to an option themselves, which a search's answer then leaves active. */
  private moved = false;
  /** Whether Enter was pressed before the search answered, which then chooses the best match. */
  private chooseBest = false;
  private wait?: ReturnType<typeof setTimeout>;
  private running?: AbortController;
  private matchCache?: {
    query: string;
    options: PickerOption[];
    found: PickerOption[];
    result: PickerOption[];
  };
  constructor() {
    // A field near the bottom of the window would otherwise open its options below it.
    const injector = inject(Injector);
    effect(() => {
      const popup = this.popup()?.nativeElement;
      this.found();
      if (popup) afterNextRender(() => popup.scrollIntoView({ block: "nearest" }), { injector });
    });
  }
  ngOnChanges(changes: SimpleChanges) {
    if (changes["value"] && !this.value && !this.open) {
      this.query = "";
      this.cancel();
      this.found.set([]);
      this.lookup.set("settled");
    }
    if (changes["options"]) {
      const count = this.matches.length;
      if (this.active >= count) this.active = Math.max(0, count - 1);
    }
    // Another search leaves out other people, so what the last one found no longer stands.
    if (changes["find"] && !changes["find"].firstChange) {
      this.cancel();
      this.found.set([]);
      if (this.query.trim()) this.lookup.set("searching");
      if (this.open) this.lookUp();
    }
  }
  ngOnDestroy() {
    this.cancel();
  }
  get nothingOffered() {
    return this.leftOut?.(this.query.trim()) ?? "";
  }
  get matches() {
    const found = this.found();
    if (
      this.matchCache &&
      this.matchCache.query === this.query &&
      this.matchCache.options === this.options &&
      this.matchCache.found === found
    )
      return this.matchCache.result;
    const trimmed = this.query.trim();
    const lowered = this.query.toLowerCase();
    let result: PickerOption[] = [];
    if (trimmed) {
      for (const option of this.options) {
        if (!option.label.toLowerCase().includes(lowered)) continue;
        result.push(option);
        if (result.length === pickerOptionLimit) break;
      }
      // While a longer query is searched for, what a shorter one found is narrowed to it.
      const people = found.filter((option) => option.label.toLowerCase().includes(lowered));
      if (people.length) {
        const order = new Intl.Collator(this.i18n.locale(undefined));
        result = [...result, ...people]
          .sort((a, b) => order.compare(a.label, b.label))
          .slice(0, pickerOptionLimit);
      }
    }
    this.matchCache = { query: this.query, options: this.options, found, result };
    return result;
  }
  search(value: string) {
    this.query = value;
    this.open = true;
    this.active = 0;
    this.moved = false;
    this.valueChange.emit("");
    this.lookUp();
  }
  focused() {
    this.open = !!this.query;
    if (this.open && this.lookup() !== "settled") this.lookUp();
  }
  blurred() {
    this.open = false;
    this.cancel();
  }
  point(index: number) {
    this.active = index;
    this.moved = true;
  }
  /** Drop the search waiting or under way. Its answer, if one still comes, is ignored. */
  private cancel() {
    clearTimeout(this.wait);
    this.running?.abort();
    this.running = undefined;
    this.chooseBest = false;
  }
  /** Search for the query once typing pauses, in place of any search before it. */
  private lookUp() {
    this.cancel();
    const find = this.find;
    if (!find) return;
    this.failed.emit("");
    if (!this.query.trim()) {
      this.found.set([]);
      this.lookup.set("settled");
      return;
    }
    this.lookup.set("searching");
    const running = (this.running = new AbortController());
    this.wait = setTimeout(() => void this.run(find, this.query, running.signal), searchDelay);
  }
  private async run(find: FindOptions, text: string, signal: AbortSignal) {
    try {
      const found = await find(text, signal);
      if (signal.aborted) return;
      const chosen = this.moved ? this.matches[this.active]?.id : undefined;
      this.found.set(found);
      this.lookup.set("settled");
      this.active = Math.max(
        0,
        this.matches.findIndex((option) => option.id === chosen),
      );
      const best = this.chooseBest ? this.matches[this.active] : undefined;
      if (best) this.choose(best);
    } catch (e) {
      if (signal.aborted) return;
      this.found.set([]);
      this.lookup.set("failed");
      this.active = 0;
      this.failed.emit(e instanceof Error ? e.message : String(e));
    }
  }
  choose(option: PickerOption) {
    this.cancel();
    this.query = option.label;
    this.open = false;
    this.valueChange.emit(option.id);
    this.picked.emit(option.id);
    if (this.clearOnPick) {
      this.query = "";
      // Input and Enter can precede the same render. In that case the bound query is
      // still its previous empty value, so Angular has no binding change to paint.
      // Clear the form control too, without emitting a second selection or search.
      this.inputModel()?.control.setValue("", {
        emitEvent: false,
        emitViewToModelChange: false,
      });
    }
  }
  key(event: KeyboardEvent) {
    if (event.key === "Escape" && this.open) {
      event.preventDefault();
      event.stopPropagation();
      this.open = false;
      this.chooseBest = false;
      return;
    }
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      this.open = true;
      this.moved = true;
      this.chooseBest = false;
      this.active = Math.max(
        0,
        Math.min(
          this.matches.length - 1,
          this.active + (event.key === "ArrowDown" ? 1 : -1),
        ),
      );
    } else if (event.key === "Enter" && this.open) {
      // The best match may still be on its way, so only an option the person moved to is chosen now.
      if (this.lookup() === "searching" && !this.moved) {
        event.preventDefault();
        this.chooseBest = true;
        return;
      }
      const match = this.matches[this.active];
      if (!match) return;
      event.preventDefault();
      this.choose(match);
    }
  }
}
