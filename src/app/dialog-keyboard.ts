import { Directive, ElementRef, HostListener, inject } from "@angular/core";

const candidates =
  'button, input:not([type="hidden"]), select, textarea, a[href], area[href], summary, iframe, ' +
  '[contenteditable]:not([contenteditable="false"]), [tabindex]';

/** Whether the element is drawn and visible, so that Tab can reach it. */
function shown(element: HTMLElement) {
  return typeof element.checkVisibility === "function"
    ? element.checkVisibility({ visibilityProperty: true })
    : element.getClientRects().length > 0;
}

/** The element that has focus, looking through every open shadow root it sits in. */
export function deepActiveElement(): Element | null {
  let element = document.activeElement;
  while (element?.shadowRoot?.activeElement) element = element.shadowRoot.activeElement;
  return element;
}

/**
 * The Tab stops inside `root` in the order Tab visits them. The walk follows the rendered tree: into
 * open shadow roots such as CEE's, through slots to what they show, and past nothing that is inert,
 * hidden or disabled. `position` is the index of the focused element among them, or of the first
 * stop after it when it is not one itself, and -1 when focus is not inside `root`.
 */
export function tabStops(root: Element, active = deepActiveElement()) {
  const stops: HTMLElement[] = [];
  let position = -1;
  const visit = (element: Element) => {
    if (element instanceof HTMLElement && element.inert) return;
    if (element === active) position = stops.length;
    if (
      element instanceof HTMLElement &&
      element.tabIndex >= 0 &&
      element.matches(candidates) &&
      !element.matches(":disabled") &&
      shown(element)
    )
      stops.push(element);
    const children =
      element.shadowRoot?.children ??
      (element instanceof HTMLSlotElement && element.assignedElements({ flatten: true }).length
        ? element.assignedElements({ flatten: true })
        : element.children);
    for (const child of children) visit(child);
  };
  visit(root);
  return { stops, position };
}

/**
 * Native modality makes the page inert, but Tab past the last control still leaves for the
 * browser's own controls. Tab at either end of the dialog therefore wraps to the other end. Inside
 * the dialog the browser moves focus itself, including through an embedded editor's shadow DOM.
 */
@Directive({ selector: "dialog[cedarDialogKeyboard]" })
export class DialogKeyboard {
  private host = inject<ElementRef<HTMLDialogElement>>(ElementRef);
  @HostListener("keydown", ["$event"])
  key(event: KeyboardEvent) {
    if (event.key !== "Tab" || event.defaultPrevented) return;
    const dialog = this.host.nativeElement;
    const { stops, position } = tabStops(dialog);
    const active = deepActiveElement();
    const isStop = position >= 0 && stops[position] === active;
    const atEnd = event.shiftKey
      ? position <= 0
      : position < 0 || position >= stops.length - (isStop ? 1 : 0);
    if (!atEnd) return;
    event.preventDefault();
    (stops[event.shiftKey ? stops.length - 1 : 0] || dialog).focus();
  }
}
