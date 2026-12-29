import { Tooltip } from "./tooltip";
import {
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  HostListener,
  computed,
  inject,
  input,
  output,
  signal,
  viewChild,
} from "@angular/core";
import { TranslatePipe } from "@ngx-translate/core";
import { Icon } from "./icon";
import { focusLeaves } from "./menu-focus";
import { bestMatch } from "./listing-preferences";

@Component({
  selector: "cedar-sort-menu",
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [Tooltip, Icon, TranslatePipe],
  templateUrl: "./sort-menu.html",
  styleUrl: "./sort-menu.scss",
})
export class SortMenu {
  readonly sort = input("name");
  readonly foldersFirst = input(false);
  readonly version = input("all");
  /** Whether the listing is a search, which can also list the best matches first. */
  readonly searching = input(false);
  readonly versionChange = output<string>();
  readonly sortChange = output<string>();
  readonly foldersFirstChange = output<boolean>();
  readonly open = signal(false);
  readonly top = signal(0);
  readonly left = signal(0);
  readonly trigger = viewChild<ElementRef<HTMLButtonElement>>("trigger");
  readonly panel = viewChild<ElementRef<HTMLElement>>("panel");
  private readonly host = inject(ElementRef<HTMLElement>);
  private readonly columns = [
    { value: "name", label: "Sort.Fields.Name" },
    { value: "lastUpdatedOnTS", label: "Sort.Fields.LastModified" },
    { value: "createdOnTS", label: "Sort.Fields.Created" },
  ];
  readonly fields = computed(() =>
    this.searching() ? [{ value: bestMatch, label: "Sort.Fields.BestMatch" }, ...this.columns] : this.columns,
  );
  /** Whether the listing has an order to turn round, which one ranked by match does not. */
  get directed() {
    return this.field !== bestMatch;
  }
  get field() {
    return this.sort().replace(/^-/, "");
  }
  get descending() {
    return this.sort().startsWith("-");
  }
  get directions() {
    return this.field === "name"
      ? ["Sort.Directions.AToZ", "Sort.Directions.ZToA"]
      : ["Sort.Directions.Oldest", "Sort.Directions.Newest"];
  }
  toggle() {
    if (this.open()) return this.close();
    const trigger = this.trigger()!.nativeElement;
    const rect = trigger.getBoundingClientRect();
    // The menu keeps the inset its style allows from each edge of the window.
    const inset = parseFloat(getComputedStyle(trigger).getPropertyValue("--cedar-space-2")) || 0;
    this.left.set(
      Math.max(inset, Math.min(rect.right - 256, window.innerWidth - 256 - inset)),
    );
    this.top.set(Math.max(inset, rect.bottom + 4));
    this.open.set(true);
    // The conditional panel must render before measuring and focusing it.
    requestAnimationFrame(() => {
      const panel = this.panel()?.nativeElement;
      if (!panel) return;
      const height = panel.getBoundingClientRect().height;
      this.top.set(
        Math.max(inset, Math.min(rect.bottom + 4, window.innerHeight - height - inset)),
      );
      panel.querySelector<HTMLElement>('[aria-checked="true"]')?.focus();
    });
  }
  close(restoreFocus = true) {
    this.open.set(false);
    if (restoreFocus) this.trigger()?.nativeElement.focus();
  }
  /** Sort by another field. Names begin at A and dates with the newest. The two dates share their direction. */
  chooseField(field: string) {
    const dates = field !== "name" && field !== bestMatch;
    const sameKind = field === this.field || (dates && this.field !== "name" && this.directed);
    const descending = sameKind ? this.descending : dates;
    this.sortChange.emit((descending ? "-" : "") + field);
    this.close();
  }
  chooseDirection(descending: boolean) {
    this.sortChange.emit((descending ? "-" : "") + this.field);
    this.close();
  }
  chooseFolders(first: boolean) {
    this.foldersFirstChange.emit(first);
    this.close();
  }
  @HostListener("keydown", ["$event"])
  onKeydown(event: KeyboardEvent) {
    if (this.open() && this.panel()?.nativeElement.contains(event.target as Node))
      this.key(event);
  }
  key(event: KeyboardEvent) {
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      this.close();
    } else if (["ArrowDown", "ArrowUp", "Home", "End"].includes(event.key)) {
      event.preventDefault();
      const buttons = [
        ...this.panel()!.nativeElement.querySelectorAll<HTMLButtonElement>(
          "button",
        ),
      ];
      const index = buttons.indexOf(
        document.activeElement as HTMLButtonElement,
      );
      const next =
        event.key === "Home"
          ? 0
          : event.key === "End"
            ? buttons.length - 1
            : (index + (event.key === "ArrowDown" ? 1 : -1) + buttons.length) %
              buttons.length;
      buttons[next]?.focus();
    }
  }
  @HostListener("document:click", ["$event"])
  outside(event: MouseEvent) {
    if (!this.host.nativeElement.contains(event.target as Node))
      this.close(false);
  }
  @HostListener("focusout", ["$event"])
  focusOut(event: FocusEvent) {
    if (focusLeaves(event, this.host.nativeElement)) this.close(false);
  }
  @HostListener("window:resize")
  resized() {
    if (this.open()) this.close(this.host.nativeElement.contains(document.activeElement));
  }
}
