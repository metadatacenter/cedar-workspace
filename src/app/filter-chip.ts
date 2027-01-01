import { Tooltip } from "./tooltip";
import { ChangeDetectionStrategy, Component, computed, input, output } from "@angular/core";
import { TranslatePipe } from "@ngx-translate/core";
import { Icon } from "./icon";

/**
 * A filter's chip. An inactive chip is named by the text it shows, which can be shorter than the
 * filter's label where the label is long. An active chip shows the filter's choice, and its name
 * begins with that choice and goes on to name the filter by its label.
 */
@Component({
  selector: "cedar-filter-chip",
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [Tooltip, Icon, TranslatePipe],
  template: `<span class="chip" [class.active]="active()">
    <button
      type="button"
      (click)="toggle.emit()"
      aria-haspopup="dialog"
      [attr.aria-expanded]="expanded()"
      [attr.aria-label]="
        active()
          ? ('Filters.ActiveChip'
            | translate: { choice: text(), filter: inText() })
          : text()
      "
      [attr.aria-controls]="expanded() ? controls() : null"
    >
      {{ text() }} <cedar-icon name="chevron-down" size="small" />
    </button>
    @if (active()) {
      <button
        type="button"
        class="clear"
        [attr.aria-label]="
          'Filters.ClearFilter' | translate: { name: inText() }
        "
        [cedarTooltip]="'Filters.ClearFilter' | translate: { name: inText() }"
        (click)="clear.emit()"
      >
        <cedar-icon name="x" size="small" />
      </button>
    }
  </span>`,
  styleUrl: "./filter-chip.scss",
})
export class FilterChip {
  readonly text = input.required<string>();
  readonly label = input.required<string>();
  /** The filter's name within a sentence, where one with a capital of its own, such as OpenView, keeps it. */
  readonly inText = computed(() => {
    const label = this.label();
    return /\p{Lu}/u.test(label.slice(1)) ? label : label.toLowerCase();
  });
  readonly controls = input.required<string>();
  readonly active = input(false);
  readonly expanded = input(false);
  readonly toggle = output<void>();
  readonly clear = output<void>();
}
