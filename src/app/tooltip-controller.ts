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

  private nextId = 0;
  private showTimer?: ReturnType<typeof setTimeout>;
  private hideTimer?: ReturnType<typeof setTimeout>;
  private pendingHost?: HTMLElement;
  private activeHost?: HTMLElement;
  private activeId?: string;
  private tip?: HTMLElement;
  private tipCleanup?: () => void;

  constructor() {
    effect(() => {
      if (this.suspended()) this.hide();
    });

    const onPointerDown = () => {
      this.pointer = true;
      if (this.pendingHost || this.activeHost) this.hide();
    };
    const onKeyDown = () => {
      this.pointer = false;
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
      if (host === this.pendingHost) return;
      this.pendingHost = host;
      this.cancelShow();
      this.showTimer = setTimeout(() => this.show(host, true), 250);
    };
    const onPointerOut = (event: PointerEvent) => {
      const target = event.target;
      const related = event.relatedTarget as Node | null;
      if (this.tip && target instanceof Node && this.tip.contains(target)) {
        if (related && (this.tip.contains(related) || this.activeHost?.contains(related))) return;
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
    const onFocusIn = () => {
      if (!this.keyboardLast() || this.suspended()) return;
      const focused = this.document.activeElement;
      if (!(focused instanceof Element)) return;
      const host = focused.closest<HTMLElement>("[data-cedar-help]");
      if (!host) return;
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
  }
  resume() {
    this.suspended.set(false);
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
  }

  private scheduleHide() {
    this.cancelHide();
    this.hideTimer = setTimeout(() => this.hideActive(), 100);
  }

  private show(host: HTMLElement, byPointer: boolean) {
    this.cancelShow();
    this.pendingHost = undefined;
    const text = host.getAttribute("data-cedar-help");
    if (!text || !host.isConnected || this.activeHost === host || this.suspended()) return;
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
    tip.style.visibility = "visible";

    const dismiss = () => this.hide();
    const escape = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      event.stopPropagation();
      this.hide();
    };
    const away = (event: PointerEvent) => {
      const target = event.target;
      if (target instanceof Node && (host.contains(target) || tip.contains(target))) return;
      if (this.hideTimer === undefined) this.hideTimer = setTimeout(() => this.hideActive(), 100);
    };
    this.zone.runOutsideAngular(() => {
      this.document.addEventListener("keydown", escape, true);
      this.document.addEventListener("scroll", dismiss, true);
      this.document.addEventListener("pointerdown", dismiss, true);
      if (byPointer) this.document.addEventListener("pointermove", away, true);
      window.addEventListener("resize", dismiss);
      window.addEventListener("blur", dismiss);
    });
    this.tipCleanup = () => {
      this.document.removeEventListener("keydown", escape, true);
      this.document.removeEventListener("scroll", dismiss, true);
      this.document.removeEventListener("pointerdown", dismiss, true);
      this.document.removeEventListener("pointermove", away, true);
      window.removeEventListener("resize", dismiss);
      window.removeEventListener("blur", dismiss);
    };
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
    this.tipCleanup?.();
    this.tipCleanup = undefined;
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
