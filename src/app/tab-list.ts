import { Directive, ElementRef, HostListener, inject } from "@angular/core";

/**
 * The keys of a tab list, as WAI-ARIA describes them. The list is one Tab stop, its selected tab,
 * which the template marks with tabindex 0. Left and Right move to the previous or next tab and
 * open it, and Home and End do the same with the first and last. A disabled tab is passed over.
 */
@Directive({ selector: "[role=tablist][cedarTabList]" })
export class TabList {
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  @HostListener("keydown", ["$event"]) key(event: KeyboardEvent) {
    if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    const tabs = [
      ...this.host.nativeElement.querySelectorAll<HTMLButtonElement>('[role="tab"]'),
    ].filter((tab) => !tab.disabled);
    const index = tabs.indexOf(event.target as HTMLButtonElement);
    if (index < 0) return;
    const last = tabs.length - 1;
    const next =
      event.key === "ArrowLeft"
        ? (index || tabs.length) - 1
        : event.key === "ArrowRight"
          ? index === last ? 0 : index + 1
          : event.key === "Home"
            ? 0
            : event.key === "End"
              ? last
              : -1;
    const tab = tabs[next];
    if (!tab) return;
    event.preventDefault();
    tab.focus();
    if (next !== index) tab.click();
  }
}
