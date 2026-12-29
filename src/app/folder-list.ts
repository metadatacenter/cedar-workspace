import { ChangeDetectionStrategy, Component, computed, inject, input, output } from "@angular/core";
import { TranslatePipe } from "@ngx-translate/core";
import { FriendlyDatePipe } from "./friendly-date";
import { I18n } from "./i18n";
import { Icon } from "./icon";
import { Resource, title } from "./resource";
import { Tooltip } from "./tooltip";
import { StatusRegion } from "./status-region";

export type FolderSort =
  "name" | "-name" | "lastUpdatedOnTS" | "-lastUpdatedOnTS";

/** A reusable folder-only listing. Its host owns navigation, paging and permissions. */
@Component({
  selector: "cedar-folder-list",
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: "resource-list" },
  imports: [TranslatePipe, FriendlyDatePipe, Icon, Tooltip, StatusRegion],
  templateUrl: "./folder-list.html",
  styleUrl: "./folder-list.scss",
})
export class FolderList {
  private readonly i18n = inject(I18n);
  readonly folders = input.required<readonly Resource[]>();
  readonly label = input.required<string>();
  readonly sort = input<FolderSort>("name");
  readonly busy = input(false);
  /** Whether the host lets the person choose another folder or order at the moment. */
  readonly disabled = input(false);
  /** Folders the person cannot open, such as those a Move would put inside themselves. */
  readonly disabledIds = input<readonly string[]>([]);
  readonly openFolder = output<string>();
  readonly sortChange = output<FolderSort>();
  /**
   * The time the folders' dates are measured from, taken whenever a new list of folders arrives. A
   * date later than this one reads as an absolute date. A time taken once, when the list was
   * created, would show a folder changed since then that way.
   */
  readonly now = computed(() => {
    this.folders();
    return Date.now();
  });
  readonly title = (folder: Resource) =>
    title(folder, this.i18n.t("Common.Untitled"));

  open(folder: Resource) {
    if (!this.busy() && !this.disabled() && !this.disabledIds().includes(folder["@id"]))
      this.openFolder.emit(folder["@id"]);
  }
  changeSort(column: "name" | "lastUpdatedOnTS") {
    if (this.busy() || this.disabled()) return;
    // Names begin at A and dates with the newest, and a second press turns the order round.
    const first: FolderSort = column === "name" ? column : `-${column}`;
    const other: FolderSort = column === "name" ? `-${column}` : column;
    this.sortChange.emit(this.sort() === first ? other : first);
  }
  direction(column: "name" | "lastUpdatedOnTS") {
    return this.sort() === column
      ? "ascending"
      : this.sort() === `-${column}`
        ? "descending"
        : "none";
  }
}
