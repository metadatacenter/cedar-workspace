import { DestroyRef, Directive, ElementRef, afterNextRender, inject } from "@angular/core";

/**
 * Keeps a focused descendant — including focus moves inside CEE's shadow root — fully inside its
 * scroll pane. Checking the enclosing Material text-field wrapper ensures a 21px native input also
 * reveals its 36px control border and focus outline when scrolled past the pane's edge.
 */
@Directive({ selector: "[cedarRevealFocus]" })
export class RevealFocus {
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;

  constructor() {
    const destroyRef = inject(DestroyRef);
    afterNextRender(() => {
      const focusRoots = new Set<ShadowRoot>();
      const reveal = (event: Event) => {
        const path = event.composedPath();
        const target = path[0];
        for (const root of focusRoots) {
          if (!root.host.isConnected) {
            root.removeEventListener("focusin", reveal);
            focusRoots.delete(root);
          }
        }
        // Focus moves within one shadow root do not fire focusin on ancestors outside it.
        // Learn that root on entry so subsequent internal moves are observed too.
        for (const node of path) {
          if (node instanceof ShadowRoot && !focusRoots.has(node)) {
            focusRoots.add(node);
            node.addEventListener("focusin", reveal);
          }
        }
        let outerTarget: EventTarget | null = target ?? null;
        while (
          outerTarget instanceof Node &&
          outerTarget.getRootNode() instanceof ShadowRoot
        ) {
          outerTarget = (outerTarget.getRootNode() as ShadowRoot).host;
        }
        if (
          !(target instanceof HTMLElement) ||
          !(outerTarget instanceof Node) ||
          !this.host.contains(outerTarget) ||
          path.some(
            (node) =>
              node instanceof Element &&
              node.matches(
                'dialog[open], [role="dialog"], [aria-modal="true"], .cdk-overlay-pane',
              ),
          )
        )
          return;
        const frame =
          target.closest(".mat-mdc-text-field-wrapper") ?? target;
        const rect = frame.getBoundingClientRect();
        const pane = this.host.getBoundingClientRect();
        if (rect.width <= 0 || rect.height <= 0 || pane.height <= 0) return;
        const padTop = parseFloat(getComputedStyle(this.host).scrollPaddingTop) || 0;
        const padBottom = parseFloat(getComputedStyle(this.host).scrollPaddingBottom) || 0;
        if (rect.top < pane.top + padTop) {
          this.host.scrollTop += rect.top - (pane.top + padTop);
        } else if (rect.bottom > pane.bottom - padBottom && rect.height <= pane.height) {
          this.host.scrollTop += rect.bottom - (pane.bottom - padBottom);
        }
      };
      this.host.addEventListener("focusin", reveal);
      destroyRef.onDestroy(() => {
        for (const root of focusRoots)
          root.removeEventListener("focusin", reveal);
        this.host.removeEventListener("focusin", reveal);
      });
    });
  }
}
