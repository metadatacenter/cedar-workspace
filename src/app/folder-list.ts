import { ChangeDetectionStrategy, Component, inject, input, output } from "@angular/core";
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
  readonly disabledId = input<string>();
  readonly openFolder = output<string>();
  readonly sortChange = output<FolderSort>();
  readonly now = Date.now();
  readonly title = (folder: Resource) =>
    title(folder, this.i18n.t("Common.Untitled"));

  open(folder: Resource) {
    if (!this.busy() && !this.disabled() && folder["@id"] !== this.disabledId())
      this.openFolder.emit(folder["@id"]);
  }
  changeSort(column: "name" | "lastUpdatedOnTS") {
    if (!this.busy() && !this.disabled())
      this.sortChange.emit(this.sort() === column ? `-${column}` : column);
  }
  direction(column: "name" | "lastUpdatedOnTS") {
    return this.sort() === column
      ? "ascending"
      : this.sort() === `-${column}`
        ? "descending"
        : "none";
  }
}
