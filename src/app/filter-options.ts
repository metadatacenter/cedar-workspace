import { ChangeDetectionStrategy, Component, input, output } from "@angular/core";
import { Icon } from "./icon";

/** A choice a filter offers. */
export interface FilterOption {
  value: string;
  label: string;
  icon?: string;
  /** What tells it from a namesake, such as a version. */
  note?: string;
}

/** Choices drawn as the Type filter draws its own, each with a checkbox, or a radio button where one excludes the rest. */
@Component({
  selector: "cedar-filter-options",
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [Icon],
  template: `
    @for (option of options(); track option.value) {
      <label class="row">
        @if (option.icon) {
          <cedar-icon [name]="option.icon" />
        }
        <span class="name">{{ option.label }}</span>
        @if (option.note) {
          <span class="note">{{ option.note }}</span>
        }
        <input
          [type]="multiple() ? 'checkbox' : 'radio'"
          autocomplete="off"
          spellcheck="false"
          [name]="id"
          [checked]="chosen().includes(option.value)"
          [disabled]="full() && !chosen().includes(option.value)"
          (change)="picked.emit(option.value)"
        />
      </label>
    }
  `,
  styleUrls: ["./filter-body.scss", "./filter-row.scss"],
  host: {
    class: "rows",
    "[attr.role]": "multiple() ? 'group' : 'radiogroup'",
    "[attr.aria-label]": "label()",
  },
})
export class FilterOptions {
  private static nextId = 0;
  readonly id = `filter-options-${FilterOptions.nextId++}`;
  readonly label = input.required<string>();
  readonly options = input.required<readonly FilterOption[]>();
  readonly chosen = input.required<readonly string[]>();
  readonly multiple = input(false);
  /** Whether as many are chosen as the filter takes. */
  readonly full = input(false);
  readonly picked = output<string>();
}
/** The choices with one of them added, or taken out when it was among them. */
export const toggled = <T>(chosen: readonly T[], value: T): T[] =>
  chosen.includes(value) ? chosen.filter((other) => other !== value) : [...chosen, value];
