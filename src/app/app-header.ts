import {
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  HostListener,
  inject,
  input,
  model,
  output,
} from "@angular/core";
import { FormsModule } from "@angular/forms";
import { type Params, RouterLink } from "@angular/router";
import { TranslatePipe } from "@ngx-translate/core";
import { Backend } from "./backend.service";
import { I18n } from "./i18n";
import { Icon } from "./icon";
import { CloseOnFocusOut } from "./menu-focus";
import { Tooltip } from "./tooltip";
// Declares the version the page's configuration sets on window.
import type {} from "./settings";

/**
 * The bar at the top of Workspace and the Groups page: the brand, which leads to the listing, the
 * search, and the user and actions menus. A page can add controls at either end, marked
 * `cedarHeaderStart` or `cedarHeaderEnd`.
 */
@Component({
  selector: "header[cedarAppHeader]",
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [FormsModule, RouterLink, TranslatePipe, Icon, Tooltip, CloseOnFocusOut],
  templateUrl: "./app-header.html",
})
export class AppHeader {
  readonly api = inject(Backend);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  readonly cedarVersion = window.cedarVersion || inject(I18n).t("Common.Unknown");
  /** Whether the profile has loaded, which decides whether the person may see Monitoring. */
  readonly ready = input(false);
  /** The query the brand's link to the listing keeps, such as the chosen view. */
  readonly brandQuery = input<Params>({});
  readonly search = model("");
  /** Emits the trimmed search when the person submits it. */
  readonly searched = output<string>();
  /** Emits when the person empties the search box with its button. */
  readonly cleared = output<void>();
  clear(input: HTMLInputElement) {
    this.search.set("");
    input.focus();
    this.cleared.emit();
  }
  submit() {
    this.searched.emit(this.search().trim());
  }
  /** A click outside an open menu closes it. */
  @HostListener("document:click", ["$event"]) dismiss(event: MouseEvent) {
    for (const menu of this.openMenus())
      if (!(event.target instanceof Node && menu.contains(event.target))) menu.open = false;
  }
  /** Escape closes an open menu and returns focus to the button that opened it. */
  @HostListener("document:keydown.escape") escape() {
    for (const menu of this.openMenus()) {
      menu.open = false;
      menu.querySelector<HTMLElement>("summary")?.focus();
    }
  }
  /** Resizing closes open header menus without pulling focus from outside the menu. */
  @HostListener("window:resize") resized() {
    for (const menu of this.openMenus()) {
      const hadFocus = menu.contains(document.activeElement);
      menu.open = false;
      if (hadFocus) menu.querySelector<HTMLElement>("summary")?.focus();
    }
  }
  private openMenus() {
    return this.host.nativeElement.querySelectorAll<HTMLDetailsElement>(".header-menu[open]");
  }
}
