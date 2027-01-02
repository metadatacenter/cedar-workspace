import { TestBed } from "@angular/core/testing";
import { ApplicationRef, Component, signal } from "@angular/core";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Tooltip } from "./tooltip";
import { TooltipController } from "./tooltip-controller";
import { host } from "../testing/host";
import { defined } from "../testing/defined";

@Component({
  imports: [Tooltip],
  template: `
    <button id="first" type="button" [cedarTooltip]="firstHelp()"><span id="first-glyph"></span>First</button>
    <button id="second" type="button" [cedarTooltip]="secondHelp()">Second</button>
  `,
})
class TooltipHost {
  readonly firstHelp = signal<string | null>("Helpful hint");
  readonly secondHelp = signal<string | null>("Second hint");
}

describe("Delegated tooltips & controller", () => {
  afterEach(() => {
    vi.useRealTimers();
    document.querySelectorAll(".workspace-tooltip").forEach((n) => n.remove());
  });

  it("leaves Escape to the next filter dialog and allows help inside it", () => {
    vi.useFakeTimers();
    const fixture = TestBed.createComponent(TooltipHost);
    fixture.detectChanges();
    const root = host(fixture);
    const hover = (button: Element) =>
      button.dispatchEvent(new PointerEvent("pointerover", { bubbles: true, pointerType: "mouse" }));
    hover(root.querySelector("#first")!);
    const filters = document.createElement("cedar-resource-filters");
    root.append(filters);
    const dialog = document.createElement("section");
    dialog.setAttribute("role", "dialog");
    filters.append(dialog);
    vi.advanceTimersByTime(300);
    expect(document.querySelector('[role="tooltip"]')).toBeNull();
    expect(dialog.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }))).toBe(true);
    const inside = root.querySelector("#second")!;
    dialog.append(inside);
    hover(inside);
    vi.advanceTimersByTime(300);
    expect(document.querySelector('[role="tooltip"]')?.textContent).toBe("Second hint");
  });

  it("shows and hides tooltips via delegated listeners without ticking Angular on hover", () => {
    vi.useFakeTimers();
    const fixture = TestBed.createComponent(TooltipHost);
    fixture.detectChanges();
    const appRef = TestBed.inject(ApplicationRef);
    const tickSpy = vi.spyOn(appRef, "tick");

    const root = host(fixture);
    const first = defined(root.querySelector<HTMLButtonElement>("#first"), "first button");
    expect(first.getAttribute("data-cedar-help")).toBe("Helpful hint");

    first.dispatchEvent(new PointerEvent("pointerover", { bubbles: true, pointerType: "mouse" }));
    expect(document.querySelector('[role="tooltip"]')).toBeNull();
    vi.advanceTimersByTime(249);
    expect(document.querySelector('[role="tooltip"]')).toBeNull();
    vi.advanceTimersByTime(1);
    const tip = defined(document.querySelector('[role="tooltip"]'), "active tooltip");
    expect(tip.textContent).toBe("Helpful hint");
    expect(tickSpy).not.toHaveBeenCalled();

    // Updating or clearing the active host's tooltip text dismisses the shown tooltip immediately.
    fixture.componentInstance.firstHelp.set("Updated hint");
    fixture.detectChanges();
    expect(document.querySelector('[role="tooltip"]')).toBeNull();
    expect(first.getAttribute("data-cedar-help")).toBe("Updated hint");
  });

  it("cancels pending hover on pointerout and suppresses tooltips while suspended", () => {
    vi.useFakeTimers();
    const fixture = TestBed.createComponent(TooltipHost);
    fixture.detectChanges();
    const controller = TestBed.inject(TooltipController);
    const root = host(fixture);
    const first = defined(root.querySelector<HTMLButtonElement>("#first"), "first button");
    const second = defined(root.querySelector<HTMLButtonElement>("#second"), "second button");

    first.dispatchEvent(new PointerEvent("pointerover", { bubbles: true, pointerType: "mouse" }));
    vi.advanceTimersByTime(100);
    first.dispatchEvent(
      new PointerEvent("pointerout", {
        bubbles: true,
        pointerType: "mouse",
        relatedTarget: second,
      }),
    );
    vi.advanceTimersByTime(300);
    expect(document.querySelector('[role="tooltip"]')).toBeNull();

    // Suspending closes any open tooltip and ignores new hovers until resumed.
    first.dispatchEvent(new PointerEvent("pointerover", { bubbles: true, pointerType: "mouse" }));
    vi.advanceTimersByTime(250);
    expect(document.querySelector('[role="tooltip"]')).not.toBeNull();
    controller.suspend();
    fixture.detectChanges();
    expect(document.querySelector('[role="tooltip"]')).toBeNull();

    second.dispatchEvent(new PointerEvent("pointerover", { bubbles: true, pointerType: "mouse" }));
    vi.advanceTimersByTime(300);
    expect(document.querySelector('[role="tooltip"]')).toBeNull();
    controller.resume();
    fixture.detectChanges();
  });

  it("closes an expiring tooltip without cancelling the next hovered tooltip", () => {
    vi.useFakeTimers();
    const fixture = TestBed.createComponent(TooltipHost);
    fixture.detectChanges();
    const root = host(fixture);
    const first = defined(root.querySelector<HTMLButtonElement>("#first"), "first button");
    const second = defined(root.querySelector<HTMLButtonElement>("#second"), "second button");

    first.dispatchEvent(new PointerEvent("pointerover", { bubbles: true, pointerType: "mouse" }));
    vi.advanceTimersByTime(250);
    expect(document.querySelector('[role="tooltip"]')?.textContent).toBe("Helpful hint");

    first.dispatchEvent(new PointerEvent("pointerout", { bubbles: true, pointerType: "mouse" }));
    second.dispatchEvent(new PointerEvent("pointerover", { bubbles: true, pointerType: "mouse" }));
    vi.advanceTimersByTime(100);
    // First tooltip hid at 100ms, while second still waits until 250ms.
    expect(document.querySelector('[role="tooltip"]')).toBeNull();
    vi.advanceTimersByTime(150);
    expect(document.querySelector('[role="tooltip"]')?.textContent).toBe("Second hint");
  });

  it("cancels pending hover on Escape and hides synchronously on suspend()", () => {
    vi.useFakeTimers();
    const fixture = TestBed.createComponent(TooltipHost);
    fixture.detectChanges();
    const controller = TestBed.inject(TooltipController);
    const root = host(fixture);
    const first = defined(root.querySelector<HTMLButtonElement>("#first"), "first button");

    first.dispatchEvent(new PointerEvent("pointerover", { bubbles: true, pointerType: "mouse" }));
    vi.advanceTimersByTime(100);
    const esc = new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true });
    document.dispatchEvent(esc);
    // Pending hover cancellation must not swallow Escape before a tooltip is visible.
    expect(esc.defaultPrevented).toBe(false);
    vi.advanceTimersByTime(300);
    expect(document.querySelector('[role="tooltip"]')).toBeNull();

    // Open tooltip and verify suspend() dismisses it synchronously without CD.
    first.dispatchEvent(new PointerEvent("pointerover", { bubbles: true, pointerType: "mouse" }));
    vi.advanceTimersByTime(250);
    expect(document.querySelector('[role="tooltip"]')).not.toBeNull();
    controller.suspend();
    expect(document.querySelector('[role="tooltip"]')).toBeNull();
    controller.resume();
  });

  it("preserves tooltip across hover-to-focus handoff when pointer leaves", () => {
    vi.useFakeTimers();
    const fixture = TestBed.createComponent(TooltipHost);
    fixture.detectChanges();
    const root = host(fixture);
    const first = defined(root.querySelector<HTMLButtonElement>("#first"), "first button");
    const second = defined(root.querySelector<HTMLButtonElement>("#second"), "second button");

    first.dispatchEvent(new PointerEvent("pointerover", { bubbles: true, pointerType: "mouse" }));
    vi.advanceTimersByTime(250);
    expect(document.querySelector('[role="tooltip"]')?.textContent).toBe("Helpful hint");

    // Keyboard focus takes over while hovered.
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "Tab", bubbles: true }));
    first.focus();
    vi.spyOn(first, "matches").mockImplementation((sel) => sel === ":focus-visible");
    first.dispatchEvent(new FocusEvent("focusin", { bubbles: true }));

    // Moving the pointer away must not dismiss the keyboard-focused tooltip.
    second.dispatchEvent(new PointerEvent("pointermove", { bubbles: true, pointerType: "mouse" }));
    vi.advanceTimersByTime(200);
    expect(document.querySelector('[role="tooltip"]')?.textContent).toBe("Helpful hint");
  });

  it("keeps a dismissed tooltip away while the pointer moves within the same control", () => {
    vi.useFakeTimers();
    const fixture = TestBed.createComponent(TooltipHost);
    fixture.detectChanges();
    const root = host(fixture);
    const first = defined(root.querySelector<HTMLButtonElement>("#first"), "first button");
    const glyph = defined(root.querySelector<HTMLElement>("#first-glyph"), "first glyph");
    const second = defined(root.querySelector<HTMLButtonElement>("#second"), "second button");
    const tip = () => document.querySelector('[role="tooltip"]');
    // Moving between a control's glyph and its padding crosses element boundaries inside one host.
    const wander = () => {
      for (const [from, to] of [
        [first, glyph],
        [glyph, first],
        [first, glyph],
      ] as const) {
        from.dispatchEvent(new PointerEvent("pointerout", { bubbles: true, pointerType: "mouse", relatedTarget: to }));
        to.dispatchEvent(new PointerEvent("pointerover", { bubbles: true, pointerType: "mouse", relatedTarget: from }));
      }
      vi.advanceTimersByTime(300);
    };

    first.dispatchEvent(new PointerEvent("pointerover", { bubbles: true, pointerType: "mouse" }));
    vi.advanceTimersByTime(250);
    expect(tip()?.textContent).toBe("Helpful hint");
    first.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, pointerType: "mouse" }));
    expect(tip()).toBeNull();
    wander();
    expect(tip()).toBeNull();

    // Entering the control from outside it shows the tooltip again.
    glyph.dispatchEvent(new PointerEvent("pointerover", { bubbles: true, pointerType: "mouse", relatedTarget: second }));
    vi.advanceTimersByTime(250);
    expect(tip()?.textContent).toBe("Helpful hint");
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
    expect(tip()).toBeNull();
    wander();
    expect(tip()).toBeNull();

    first.dispatchEvent(new PointerEvent("pointerover", { bubbles: true, pointerType: "mouse", relatedTarget: null }));
    vi.advanceTimersByTime(250);
    expect(tip()?.textContent).toBe("Helpful hint");
  });
});
