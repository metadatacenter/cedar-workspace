import { ChangeDetectionStrategy, Component, computed, input, linkedSignal, output, signal } from "@angular/core";
import { TranslatePipe } from "@ngx-translate/core";
import type { Bounds } from "./more-filters";

/** Two boxes side by side, either of which may stay empty. */
@Component({
  selector: "cedar-filter-bounds",
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [TranslatePipe],
  template: `
    <div class="pair">
      @for (end of ends; track end) {
        <label>
          {{ labels()[end] | translate }}
          <input
            #box
            type="text"
            spellcheck="false"
            autocomplete="off"
            autocorrect="off"
            autocapitalize="off"
            [attr.inputmode]="numeric() ? 'numeric' : null"
            [value]="value()?.[end] ?? ''"
            [attr.aria-invalid]="marked(end) ? true : null"
            [attr.aria-describedby]="marked(end) ? id + '-error' : null"
            (input)="edit(end, box.value)"
            (change)="left.set(true)"
            (keydown.enter)="enter($event)"
          />
        </label>
      }
    </div>
    @if (shown()) {
      <p class="error" role="alert" [id]="id + '-error'">{{ problem() | translate }}</p>
    }
    <p class="hint">{{ hint() | translate }}</p>
  `,
  styleUrls: ["./filter-body.scss", "./filter-box.scss", "./filter-bounds.scss"],
})
export class FilterBounds {
  private static nextId = 0;
  readonly id = `filter-bounds-${FilterBounds.nextId++}`;
  readonly ends = ["from", "to"] as const;
  readonly value = input<Bounds>();
  /** The translation keys of the two labels. */
  readonly labels = input.required<Bounds>();
  readonly hint = input.required<string>();
  readonly numeric = input(false);
  /** What is wrong with the bounds, as a translation key. */
  readonly problem = input("");
  /** The boxes that problem is in. */
  readonly wrong = input<readonly (keyof Bounds)[]>([]);
  readonly changed = output<Bounds>();
  readonly apply = output<void>();
  /** What is chosen, which holds a choice from the moment it is made. */
  private readonly held = linkedSignal(() => this.value());
  /** Whether a box was left or Enter pressed. Until then a bound may be half typed. */
  readonly left = signal(false);
  readonly shown = computed(() => this.left() && !!this.problem());
  readonly marked = (end: keyof Bounds) => this.shown() && this.wrong().includes(end);
  edit(end: "from" | "to", text: string) {
    const bounds = { from: "", to: "", ...this.held(), [end]: text };
    this.held.set(bounds);
    this.changed.emit(bounds);
  }
  enter(event: Event) {
    event.preventDefault();
    this.left.set(true);
    if (!this.problem()) this.apply.emit();
  }
}
