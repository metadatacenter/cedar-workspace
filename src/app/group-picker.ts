import {
  ChangeDetectionStrategy,
  Component,
  Input,
  Output,
  EventEmitter,
  OnChanges,
  SimpleChanges,
  viewChild,
} from "@angular/core";
import { FormsModule, NgModel } from "@angular/forms";
import { TranslatePipe } from "@ngx-translate/core";
import { StatusRegion } from "./status-region";

@Component({
  selector: "cedar-group-picker",
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [FormsModule, TranslatePipe, StatusRegion],
  template: `
    <cedar-status
      [text]="
        open && query.trim() && !matches.length
          ? ('GroupPicker.NoMatches' | translate)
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
      (focus)="open = !!query"
      (blur)="open = false"
    />
    @if (open && matches.length) {
      <div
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
            (pointermove)="active = i"
            (mousedown)="$event.preventDefault()"
            (click)="choose(option)"
          >
            {{ option.label }}
          </button>
        }
      </div>
    } @else if (open && query.trim()) {
      <p>{{ "GroupPicker.NoMatches" | translate }}</p>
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
export class GroupPicker implements OnChanges {
  @Input() id = "";
  @Input() label = "";
  @Input() labelledBy = "";
  @Input() placeholder = "";
  @Input() options: { id: string; label: string }[] = [];
  @Input() value = "";
  @Input() clearOnPick = false;
  @Input() disabled = false;
  @Output() valueChange = new EventEmitter<string>();
  @Output() picked = new EventEmitter<string>();
  query = "";
  private readonly inputModel = viewChild(NgModel);
  open = false;
  active = 0;
  private matchCache?: {
    query: string;
    options: { id: string; label: string }[];
    result: { id: string; label: string }[];
  };
  ngOnChanges(changes: SimpleChanges) {
    if (changes["value"] && !this.value && !this.open) this.query = "";
    if (changes["options"]) {
      const count = this.matches.length;
      if (this.active >= count) this.active = Math.max(0, count - 1);
    }
  }
  get matches() {
    if (
      this.matchCache &&
      this.matchCache.query === this.query &&
      this.matchCache.options === this.options
    )
      return this.matchCache.result;
    const trimmed = this.query.trim();
    const lowered = this.query.toLowerCase();
    const result: { id: string; label: string }[] = [];
    if (trimmed) {
      for (const option of this.options) {
        if (!option.label.toLowerCase().includes(lowered)) continue;
        result.push(option);
        if (result.length === 10) break;
      }
    }
    this.matchCache = { query: this.query, options: this.options, result };
    return result;
  }
  search(value: string) {
    this.query = value;
    this.open = true;
    this.active = 0;
    this.valueChange.emit("");
  }
  choose(option: { id: string; label: string }) {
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
      return;
    }
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      this.open = true;
      this.active = Math.max(
        0,
        Math.min(
          this.matches.length - 1,
          this.active + (event.key === "ArrowDown" ? 1 : -1),
        ),
      );
    } else if (event.key === "Enter" && this.open) {
      const match = this.matches[this.active];
      if (!match) return;
      event.preventDefault();
      this.choose(match);
    }
  }
}
