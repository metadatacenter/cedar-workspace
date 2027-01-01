import { ChangeDetectionStrategy, Component, computed, inject, input, output } from "@angular/core";
import { FormsModule } from "@angular/forms";
import { TranslatePipe } from "@ngx-translate/core";
import { type DatePreset, type DateRange, rangeBounds, rangeProblem } from "./date-range";
import { Icon } from "./icon";
import { RangeText } from "./range-text";

/** Chooses a range of days, by name or by its first and last day. */
@Component({
  selector: "cedar-filter-dates",
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [FormsModule, Icon, TranslatePipe],
  templateUrl: "./filter-dates.html",
  styleUrl: "./filter-dates.scss",
})
export class FilterDates {
  private static nextId = 0;
  readonly id = `filter-dates-${FilterDates.nextId++}`;
  readonly value = input<DateRange>();
  readonly changed = output<DateRange>();
  private readonly range = inject(RangeText);
  readonly problem = computed(() => rangeProblem(this.value()));
  get presets() {
    return this.range.presets();
  }
  preset(preset: DatePreset) {
    // A custom range begins at the days on show.
    this.changed.emit({ ...this.value(), preset, ...(preset === "custom" ? {} : rangeBounds({ preset })) });
  }
  edit(end: "after" | "before", value: string) {
    this.changed.emit({ ...this.value(), preset: "custom", [end]: value || undefined });
  }
}
