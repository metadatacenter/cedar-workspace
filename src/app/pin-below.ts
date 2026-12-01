import {
  DestroyRef,
  Directive,
  ElementRef,
  afterNextRender,
  inject,
  input,
} from "@angular/core";

/**
 * Holds a sticky element directly beneath a sticky bar, whatever height the bar wraps to. The page
 * keeps the room both take clear when it scrolls something into view, so a field reached by Tab or
 * by a listed problem comes to rest below them rather than under them.
 */
@Directive({ selector: "[cedarPinBelow]" })
export class PinBelow {
  readonly cedarPinBelow = input.required<HTMLElement>();
  private readonly host =
    inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;

  constructor() {
    const destroyRef = inject(DestroyRef);
    afterNextRender(() => {
      const bar = this.cedarPinBelow();
      const root = document.documentElement;
      const place = () => {
        this.host.style.top = `${bar.offsetHeight}px`;
        root.style.scrollPaddingTop = `${bar.offsetHeight + this.host.offsetHeight}px`;
      };
      const observer = new ResizeObserver(place);
      observer.observe(bar, { box: "border-box" });
      observer.observe(this.host, { box: "border-box" });
      // WebKit can focus a partly visible input without honoring scroll-padding.
      // Reveal only the obscured edge, keeping ordinary focus and the layout unchanged.
      const focusRoots = new Set<ShadowRoot>();
      const revealFocus = (event: Event) => {
        const path = event.composedPath();
        const target = path[0];
        // Focus moves within one shadow root are not composed to the document.
        // Learn that root on entry, then observe subsequent internal moves there.
        for (const node of path) {
          if (node instanceof ShadowRoot && !focusRoots.has(node)) {
            focusRoots.add(node);
            node.addEventListener("focusin", revealFocus);
          }
        }
        let outerTarget = target;
        while (
          outerTarget instanceof Node &&
          outerTarget.getRootNode() instanceof ShadowRoot
        ) {
          outerTarget = (outerTarget.getRootNode() as ShadowRoot).host;
        }
        if (
          !(target instanceof HTMLElement) ||
          !(outerTarget instanceof Node) ||
          !this.host.parentElement?.contains(outerTarget) ||
          this.host.contains(outerTarget) ||
          !(
            this.host.compareDocumentPosition(outerTarget) &
            Node.DOCUMENT_POSITION_FOLLOWING
          ) ||
          path.some(
            (node) =>
              node instanceof Element &&
              node.matches(
                'dialog[open], [role="dialog"], [aria-modal="true"], .cdk-overlay-pane',
              ),
          )
        )
          return;
        const rect = target.getBoundingClientRect();
        const edge = bar.offsetHeight + this.host.offsetHeight;
        if (rect.width > 0 && rect.height > 0 && rect.top < edge) {
          root.scrollTop += rect.top - edge - 1;
        }
      };
      document.addEventListener("focusin", revealFocus);
      destroyRef.onDestroy(() => {
        observer.disconnect();
        for (const root of focusRoots)
          root.removeEventListener("focusin", revealFocus);
        document.removeEventListener("focusin", revealFocus);
        root.style.removeProperty("scroll-padding-top");
      });
    });
  }
}
