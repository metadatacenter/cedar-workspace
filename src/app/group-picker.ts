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
import { folded, nameMatches } from "./folded";
import { I18n } from "./i18n";
import { StatusRegion } from "./status-region";

export interface PickerOption {
  id: string;
  label: string;
  /** The part of the label that is a name. A match in it comes before one in the rest of the label. */
  name?: string;
  /** What is shown at the end of the option's row, such as a role. A search does not read it. */
  note?: string;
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
          ? nothingOffered || (noMatchKey | translate)
          : open && more
            ? ('GroupPicker.More' | translate: { limit })
            : ''
      "
    />
    @if (!labelledBy) {
      <label [for]="id + '-input'">{{ label }}</label>
    }
    <input
      #field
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
      [ngModelOptions]="{ standalone: true }"
      (ngModelChange)="search($event)"
      (keydown)="key($event)"
      (focus)="focused()"
      (click)="opened()"
      (blur)="blurred()"
    />
    @if (open && matches.length) {
      <div #popup class="options" (mousedown)="$event.preventDefault()">
        @if (suggesting) {
          <p class="aside" aria-hidden="true">{{ suggestionsLabel }}</p>
        }
        <div role="listbox" [attr.aria-label]="suggesting ? suggestionsLabel : label" [id]="id + '-options'">
          @for (option of matches; track option.id; let i = $index) {
            <button
              type="button"
              tabindex="-1"
              role="option"
              [id]="id + '-option-' + i"
              [attr.aria-selected]="i === active"
              [class.active]="i === active"
              (pointermove)="point(i, $event)"
              (mousedown)="$event.preventDefault()"
              (click)="choose(option)"
            >
              <span>{{ option.label }}</span>
              @if (suggesting && option.note) {
                <span class="note">{{ option.note }}</span>
              }
            </button>
          }
        </div>
        @if (more) {
          <p class="aside">{{ "GroupPicker.More" | translate: { limit } }}</p>
        }
      </div>
    } @else if (open && query.trim() && lookup() === 'settled') {
      <p #popup class="options">{{ nothingOffered || (noMatchKey | translate) }}</p>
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
      /* In a filter's popover, which scrolls and clips, the options take room of their own, and the
         box leaves some for the icon drawn in it. */
      :host(.inline) input {
        padding-inline-start: var(--cedar-control-height-default);
      }
      :host(.inline) .options {
        position: static;
        overflow-y: auto;
        max-height: var(--filter-options-height, none);
        margin-block-start: var(--cedar-space-1);
        box-shadow: none;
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
      [role="listbox"] {
        max-height: 50vh;
        overflow-y: auto;
      }
      :host(.inline) [role="listbox"] {
        /* The overflow note scrolls with the matches in a constrained filter. */
        max-height: none;
        overflow: visible;
      }
      p {
        margin: 0;
        padding: var(--cedar-space-1) var(--cedar-space-3);
        color: var(--cedar-text-muted);
      }
      p.options {
        padding: var(--cedar-space-2) var(--cedar-space-3);
      }
      .aside:first-child {
        font-weight: var(--cedar-font-weight-medium);
      }
      .note {
        flex: none;
        color: var(--cedar-text-muted);
      }
      button {
        display: flex;
        justify-content: space-between;
        gap: var(--cedar-space-3);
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
  /** What is offered before anything is typed, once the box is clicked or the Down arrow pressed. */
  @Input() suggestions: PickerOption[] = [];
  @Input() suggestionsLabel = "";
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
  private readonly field = viewChild.required<ElementRef<HTMLInputElement>>("field");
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
  private lastChosenLabel = "";
  readonly limit = pickerOptionLimit;
  private matchCache?: {
    query: string;
    options: PickerOption[];
    suggestions: PickerOption[];
    found: PickerOption[];
    language: string;
    result: PickerOption[];
    more: boolean;
  };
  constructor() {
    // A field near the bottom of the window would otherwise open its options below it.
    const injector = inject(Injector);
    effect(() => {
      const popup = this.popup()?.nativeElement;
      this.found();
      // The people filter fits its inline field and active option together.
      if (popup && !this.inline) afterNextRender(() => popup.scrollIntoView({ block: "nearest" }), { injector });
    });
  }
  private get inline() {
    return this.popup()?.nativeElement.parentElement?.classList.contains("inline");
  }
  ngOnChanges(changes: SimpleChanges) {
    if (
      changes["value"] &&
      !this.value &&
      (!this.open || (this.lastChosenLabel !== "" && this.query === this.lastChosenLabel))
    ) {
      this.query = "";
      this.lastChosenLabel = "";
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
  get noMatchKey() {
    return this.find && this.query.includes("@")
      ? "GroupPicker.SearchByNameHint"
      : "GroupPicker.NoMatches";
  }
  /** Whether the suggestions show, in place of matches. */
  get suggesting() {
    return !this.query.trim();
  }
  get matches() {
    return this.matched().result;
  }
  /** Whether more options match than the picker lists. */
  get more() {
    return this.matched().more;
  }
  private matched() {
    const { query, options, suggestions } = this;
    const found = this.found();
    const language = this.i18n.language;
    const cache = this.matchCache;
    if (
      cache &&
      cache.query === query &&
      cache.options === options &&
      cache.suggestions === suggestions &&
      cache.found === found &&
      cache.language === language
    )
      return cache;
    const text = folded(query.trim(), language);
    // While a longer query is searched for, what a shorter one found is narrowed to it.
    const all = text ? this.ranked([...options, ...found], text, language) : suggestions;
    const more = !!text && all.length > pickerOptionLimit;
    return (this.matchCache = {
      query,
      options,
      suggestions,
      found,
      language,
      result: more ? all.slice(0, pickerOptionLimit) : all,
      more,
    });
  }
  /**
   * The options that hold the text, best match first: a name that is the text, then one that begins
   * with it, then one that holds it, then one with its words in another order, and last a label that
   * holds it elsewhere, such as in a description. Enter chooses the first, so typing a whole name chooses that name.
   */
  private ranked(options: PickerOption[], text: string, language: string) {
    const order = new Intl.Collator(this.i18n.locale(undefined));
    const everyone = folded(this.i18n.t("Common.Everyone"), language);
    const alias =
      text === "everybody" || (text === "everyone" && everyone !== "everyone")
        ? everyone
        : null;
    const score = (own: string, full: string, name: string, queryText: string) => {
      if (own === queryText) return 0;
      if (own.startsWith(queryText)) return 1;
      if (own.includes(queryText)) return 2;
      if (nameMatches(name, queryText, language)) return 3;
      return full.includes(queryText) ? 4 : -1;
    };
    const rank = ({ label, name = label }: PickerOption) => {
      const own = folded(name, language);
      const full = folded(label, language);
      const primary = score(own, full, name, text);
      if (primary >= 0 || !alias) return primary;
      return own === alias ? 1 : -1;
    };
    return options
      .map((option) => ({ option, rank: rank(option) }))
      .filter((match) => match.rank >= 0)
      .sort((a, b) => a.rank - b.rank || order.compare(a.option.label, b.option.label))
      .map((match) => match.option);
  }
  search(value: string) {
    this.query = value;
    const popup = this.popup()?.nativeElement;
    if (popup && this.inline) popup.scrollTop = 0;
    this.open = true;
    this.active = 0;
    this.moved = false;
    this.valueChange.emit("");
    this.lookUp();
  }
  /** Offer what the text matches again, unless it is the name of the one already chosen. */
  focused() {
    this.open = !!this.query && !this.value;
    if (this.open && this.lookup() !== "settled") this.lookUp();
  }
  /**
   * Take the next name while the one chosen is being saved. What was chosen stays, selected, so that
   * the first letter typed takes its place and none is lost to the wait.
   */
  readyForNext() {
    const field = this.field().nativeElement;
    field.focus();
    field.select();
  }
  /** Offer the suggestions. Focus alone does not, since it also returns here after a choice. */
  opened() {
    if (this.open || !this.suggesting || !this.suggestions.length) return;
    this.open = true;
    this.active = 0;
    this.moved = false;
  }
  blurred() {
    this.open = false;
    this.cancel();
  }
  point(index: number, event: PointerEvent) {
    // WebKit also reports pointer moves when keyboard scrolling moves the list under a stationary pointer.
    if (this.inline && event.movementX === 0 && event.movementY === 0) return;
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
    this.lastChosenLabel = option.label;
    this.open = false;
    this.valueChange.emit(option.id);
    this.picked.emit(option.id);
    if (this.clearOnPick) {
      this.query = "";
      this.lastChosenLabel = "";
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
      if (!this.open && this.suggesting) {
        this.opened();
        return;
      }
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
      this.popup()
        ?.nativeElement.querySelectorAll('[role="option"]')
        [this.active]?.scrollIntoView?.({ block: "nearest" });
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
