import { ChangeDetectionStrategy, Component, input, model } from "@angular/core";
import { Icon } from "./icon";

/** The box at the top of a filter's popover that narrows the choices beneath it. */
@Component({
  selector: "cedar-filter-find",
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [Icon],
  template: `
    <cedar-icon name="search" size="small" />
    <input
      #box
      type="text"
      spellcheck="false"
      autocomplete="off"
      autocorrect="off"
      autocapitalize="off"
      writingsuggestions="false"
      maxlength="200"
      [attr.aria-label]="label()"
      [placeholder]="label()"
      [value]="text()"
      (input)="text.set(box.value)"
    />
  `,
  styleUrls: ["./filter-body.scss", "./filter-box.scss"],
  host: { class: "find" },
})
export class FilterFind {
  readonly label = input.required<string>();
  readonly text = model("");
}
