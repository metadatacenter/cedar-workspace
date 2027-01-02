import { coversControl } from "./covered-control";
import { DOCUMENT, DestroyRef, Injectable, NgZone, effect, inject, signal } from "@angular/core";

/**
 * Shared suppression for pointer gestures, delegated tooltip lifecycle, and the input that
 * last moved focus.
 */
@Injectable({ providedIn: "root" })
export class TooltipController {
  private readonly document = inject(DOCUMENT);
  private readonly zone = inject(NgZone);
  private readonly suspended = signal(false);
  readonly suppressed = this.suspended.asReadonly();
  private pointer = false;
  private tabbed = false;
  private acted = false;

  private nextId = 0;
  private showTimer?: ReturnType<typeof setTimeout>;
  private hideTimer?: ReturnType<typeof setTimeout>;
  private pendingHost?: HTMLElement;
  private activeHost?: HTMLElement;
  private activeId?: string;
  private tip?: HTMLElement;
  private dismissCleanup?: () => void;
  private awayCleanup?: () => void;

  constructor() {
    effect(() => {
      if (this.suspended()) this.hide();
    });

    const onPointerDown = () => {
      this.pointer = true;
      if (this.pendingHost || this.activeHost) this.hide();
    };
    const onKeyDown = (event: KeyboardEvent) => {
      this.pointer = false;
      this.tabbed = event.key === "Tab";
      this.acted = ["Enter", " ", "Escape"].includes(event.key);
    };
    const onPointerOver = (event: PointerEvent) => {
      if (event.pointerType === "touch" || this.suspended()) return;
      const target = event.target;
      if (!(target instanceof Element)) return;
      if (this.tip?.contains(target)) {
        this.cancelHide();
        return;
      }
      const host = target.closest<HTMLElement>("[data-cedar-help]");
      if (!host) return;
      if (host === this.activeHost) {
        this.cancelHide();
        return;
      }
      // Only entering a control arms its tooltip. A move between the control's own parts must not
      // bring back a tooltip that a press or Escape dismissed.
      const from = event.relatedTarget;
      if (from instanceof Node && host.contains(from)) return;
      if (host === this.pendingHost) return;
      this.pendingHost = host;
      this.cancelShow();
      this.attachDismissListeners();
      this.showTimer = setTimeout(() => this.show(host, true), 250);
    };
    const onPointerOut = (event: PointerEvent) => {
      const target = event.target;
      const related = event.relatedTarget as Node | null;
      if (this.tip && target instanceof Node && this.tip.contains(target)) {
        const nextHost = related instanceof Element ? related.closest<HTMLElement>("[data-cedar-help]") : null;
        if ((related && this.tip.contains(related)) || nextHost === this.activeHost) return;
        this.scheduleHide();
        return;
      }
      if (this.pendingHost && target instanceof Node && this.pendingHost.contains(target)) {
        const nextHost = related instanceof Element ? related.closest<HTMLElement>("[data-cedar-help]") : null;
        if (nextHost !== this.pendingHost) {
          this.pendingHost = undefined;
          this.cancelShow();
        }
      }
      if (this.activeHost && target instanceof Node && this.activeHost.contains(target)) {
        const nextHost = related instanceof Element ? related.closest<HTMLElement>("[data-cedar-help]") : null;
        if (nextHost === this.activeHost || (related && this.tip?.contains(related))) return;
        this.scheduleHide();
      }
    };
    const onFocusIn = (event: FocusEvent) => {
      // Enter, Space and Escape act on a control rather than move to one. Focus that moves after them was
      // moved by the page, as when a dialog closes, and help there would cover what the person does next.
      if (!this.keyboardLast() || this.acted || this.suspended()) return;
      const focused = this.document.activeElement;
      if (!(focused instanceof Element)) return;
      const host = focused.closest<HTMLElement>("[data-cedar-help]");
      if (!host) return;
      // A dialog gives a control focus as it opens. Help there would take the Escape meant for the dialog,
      // so it waits until the person moves to the control.
      const dialog = focused.closest("dialog");
      const from = event.relatedTarget;
      if (dialog && !this.tabbed && !(from instanceof Node && dialog.contains(from))) return;
      if (
        host.matches(":focus-visible") ||
        (focused !== host && focused.matches(':focus-visible[aria-disabled="true"]'))
      )
        this.show(host, false);
    };
    const onFocusOut = (event: FocusEvent) => {
      if (this.activeHost && event.target instanceof Node && this.activeHost.contains(event.target)) {
        const next = event.relatedTarget;
        if (!(next instanceof Node && this.activeHost.contains(next))) this.hideActive();
      }
      if (this.pendingHost && event.target instanceof Node && this.pendingHost.contains(event.target)) {
        const next = event.relatedTarget;
        if (!(next instanceof Node && this.pendingHost.contains(next))) this.cancelPending();
      }
    };

    // Delegate tooltip triggers once outside Angular so hovering/focusing large lists causes zero CD ticks.
    this.zone.runOutsideAngular(() => {
      this.document.addEventListener("pointerdown", onPointerDown, true);
      this.document.addEventListener("keydown", onKeyDown, true);
      this.document.addEventListener("pointerover", onPointerOver, { capture: true, passive: true });
      this.document.addEventListener("pointerout", onPointerOut, { capture: true, passive: true });
      this.document.addEventListener("focusin", onFocusIn, true);
      this.document.addEventListener("focusout", onFocusOut, true);
    });

    inject(DestroyRef).onDestroy(() => {
      this.hide();
      this.document.removeEventListener("pointerdown", onPointerDown, true);
      this.document.removeEventListener("keydown", onKeyDown, true);
      this.document.removeEventListener("pointerover", onPointerOver, true);
      this.document.removeEventListener("pointerout", onPointerOut, true);
      this.document.removeEventListener("focusin", onFocusIn, true);
      this.document.removeEventListener("focusout", onFocusOut, true);
    });
  }

  /** Whether the last input came from the keyboard, or no input has come yet. */
  keyboardLast() {
    return !this.pointer;
  }

  owns(host: HTMLElement): boolean {
    return this.activeHost === host || this.pendingHost === host;
  }

  suspend() {
    this.suspended.set(true);
    this.hide();
  }
  resume() {
    this.suspended.set(false);
  }

  private behindFilter(host: HTMLElement) {
    const dialog = this.document.querySelector('cedar-resource-filters [role="dialog"]');
    return !!dialog && !dialog.contains(host);
  }

  private attachDismissListeners() {
    if (this.dismissCleanup) return;
    const dismiss = () => this.hide();
    const escape = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      if (this.tip && this.activeHost && !this.behindFilter(this.activeHost)) {
        event.preventDefault();
        event.stopPropagation();
      }
      this.hide();
    };
    this.zone.runOutsideAngular(() => {
      this.document.addEventListener("keydown", escape, true);
      this.document.addEventListener("scroll", dismiss, true);
      window.addEventListener("resize", dismiss);
      window.addEventListener("blur", dismiss);
    });
    this.dismissCleanup = () => {
      this.document.removeEventListener("keydown", escape, true);
      this.document.removeEventListener("scroll", dismiss, true);
      window.removeEventListener("resize", dismiss);
      window.removeEventListener("blur", dismiss);
    };
  }

  private detachDismissIfIdle() {
    if (!this.activeHost && !this.pendingHost) {
      this.dismissCleanup?.();
      this.dismissCleanup = undefined;
    }
  }

  private detachAway() {
    this.awayCleanup?.();
    this.awayCleanup = undefined;
  }

  private cancelShow() {
    clearTimeout(this.showTimer);
    this.showTimer = undefined;
  }

  private cancelHide() {
    clearTimeout(this.hideTimer);
    this.hideTimer = undefined;
  }

  private cancelPending(host?: HTMLElement) {
    if (host && this.pendingHost !== host) return;
    this.pendingHost = undefined;
    this.cancelShow();
    this.detachDismissIfIdle();
  }

  private scheduleHide() {
    this.cancelHide();
    this.hideTimer = setTimeout(() => this.hideActive(), 100);
  }

  private show(host: HTMLElement, byPointer: boolean) {
    this.cancelShow();
    this.pendingHost = undefined;
    const text = host.getAttribute("data-cedar-help");
    if (!text || !host.isConnected || this.suspended() || this.behindFilter(host)) {
      this.detachDismissIfIdle();
      return;
    }
    if (this.activeHost === host) {
      if (!byPointer) {
        // Focus took over an already hovered tooltip: cancel any pending pointer hide and
        // detach the pointer-only away watcher so moving the cursor does not dismiss focus help.
        this.cancelHide();
        this.detachAway();
      }
      return;
    }
    this.hideActive();
    const id = `workspace-help-${this.nextId++}`;
    this.activeHost = host;
    this.activeId = id;
    const tip = this.document.createElement("span");
    this.tip = tip;
    tip.id = id;
    tip.className = "workspace-tooltip";
    tip.setAttribute("role", "tooltip");
    tip.textContent = text;
    // A modal's help must share its top layer rather than sit behind it.
    (host.closest("dialog") || this.document.body).append(tip);
    // Help that repeats the control's name adds nothing, so a screen reader is not given it twice.
    if (!this.repeatsName(host, text)) {
      const descriptions =
        host
          .getAttribute("aria-describedby")
          ?.split(/\s+/)
          .filter(Boolean) || [];
      host.setAttribute("aria-describedby", [...descriptions, id].join(" "));
    }
    const anchor = host.getBoundingClientRect();
    const bounds = tip.getBoundingClientRect();
    const gutter = parseFloat(getComputedStyle(tip).getPropertyValue("--cedar-space-2")) || 0;
    tip.style.left = `${Math.max(gutter, Math.min(anchor.left, innerWidth - bounds.width - gutter))}px`;
    const below = anchor.bottom + 4;
    tip.style.top = `${Math.max(gutter, below + bounds.height <= innerHeight - gutter ? below : anchor.top - bounds.height - 4)}px`;
    if (host.hasAttribute("data-cedar-help-clears")) this.clearControls(host, tip, gutter);
    tip.style.visibility = "visible";

    this.attachDismissListeners();
    if (byPointer) {
      const away = (event: PointerEvent) => {
        const target = event.target;
        if (target instanceof Node && (host.contains(target) || tip.contains(target))) return;
        if (this.hideTimer === undefined) this.hideTimer = setTimeout(() => this.hideActive(), 100);
      };
      this.zone.runOutsideAngular(() => {
        this.document.addEventListener("pointermove", away, true);
      });
      this.awayCleanup = () => {
        this.document.removeEventListener("pointermove", away, true);
      };
    }
  }

  /**
   * Move help that covers another control above its own control, beside it, or off to its left, when
   * it covers none there. A control that refuses a press can be covered, since a press on it does
   * nothing. Help that covers a control wherever it goes lets a press through to it.
   */
  private clearControls(host: HTMLElement, tip: HTMLElement, gutter: number) {
    const ignored = (control: HTMLElement) =>
      host.contains(control) ||
      tip.contains(control) ||
      control.matches(':disabled, [aria-disabled="true"]') ||
      !!control.closest('[aria-disabled="true"], [aria-hidden="true"]');
    const box = tip.getBoundingClientRect();
    if (!coversControl(box, ignored)) return;
    const anchor = host.getBoundingClientRect();
    const middle = anchor.top + (anchor.height - box.height) / 2;
    const places = [
      { left: box.left, top: anchor.top - box.height - 4 },
      { left: anchor.left - box.width - 4, top: middle },
      { left: anchor.right + 4, top: middle },
      { left: anchor.left - box.width - 4, top: anchor.bottom + 4 },
      { left: anchor.left - box.width - 4, top: anchor.top - box.height - 4 },
    ];
    const clear = places.find(({ left, top }) => {
      const right = left + box.width;
      const bottom = top + box.height;
      const shown =
        left >= gutter && top >= gutter && right <= innerWidth - gutter && bottom <= innerHeight - gutter;
      return shown && !coversControl({ left, right, top, bottom }, ignored);
    });
    if (!clear) {
      tip.style.pointerEvents = "none";
      return;
    }
    tip.style.left = `${clear.left}px`;
    tip.style.top = `${clear.top}px`;
  }

  /** Whether `text` says what the control's name says, whether its label or its own text gives it. */
  private repeatsName(host: HTMLElement, text: string) {
    const words = (value: string) => value.replace(/\s+/g, " ").trim();
    return words(host.getAttribute("aria-label") ?? host.textContent ?? "") === words(text);
  }

  hide(host?: HTMLElement) {
    this.cancelPending(host);
    this.hideActive(host);
  }

  private hideActive(host?: HTMLElement) {
    if (host && this.activeHost !== host) return;
    this.cancelHide();
    const active = this.activeHost;
    const id = this.activeId;
    this.activeHost = undefined;
    this.activeId = undefined;
    this.tip?.remove();
    this.tip = undefined;
    this.detachAway();
    this.detachDismissIfIdle();
    if (active && id) {
      const descriptions = active
        .getAttribute("aria-describedby")
        ?.split(/\s+/)
        .filter((entry) => entry && entry !== id);
      if (descriptions?.length) active.setAttribute("aria-describedby", descriptions.join(" "));
      else active.removeAttribute("aria-describedby");
    }
  }
}
