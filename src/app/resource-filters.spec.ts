import { TestBed } from "@angular/core/testing";
import { afterEach, describe, expect, it, vi } from "vitest";
import { emptyFilters } from "./listing-filters";
import { ResourceFilters } from "./resource-filters";
import { host } from "../testing/host";
import { instance } from "../testing/instance";

describe("Workspace filter popover", () => {
  afterEach(() => vi.useRealTimers());

  for (const kind of ["type", "date"] as const)
    it(`fits and focuses the ${kind} popover when it is drawn, without a timer`, async () => {
      const fixture = TestBed.createComponent(ResourceFilters);
      fixture.componentRef.setInput("value", emptyFilters());
      await fixture.whenStable();
      // Fitting and focusing must run on render rather than a timer; a timer firing before
      // render leaves the popover at its fallback height (pushing Apply below a 375 by 1000
      // window) and unfocused.
      vi.useFakeTimers();
      fixture.componentInstance.toggle(kind);
      fixture.detectChanges();
      const popup = instance(
        host(fixture).querySelector('[role="dialog"]'),
        HTMLElement,
        "filter popover",
      );
      expect(popup.style.getPropertyValue("--filter-available-height")).toMatch(
        /^\d+(\.\d+)?px$/,
      );
      expect(popup.contains(document.activeElement)).toBe(true);
    });

  it("closes an open popover when interacting with the sibling version select", async () => {
    const fixture = TestBed.createComponent(ResourceFilters);
    fixture.componentRef.setInput("value", emptyFilters());
    await fixture.whenStable();
    fixture.componentInstance.toggle("type");
    fixture.detectChanges();
    expect(fixture.componentInstance.open()).toBe("type");
    const select = instance(
      host(fixture).querySelector("select"),
      HTMLSelectElement,
      "version select",
    );
    select.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    expect(fixture.componentInstance.open()).toBeNull();
  });

  it("closes an open popover when focus moves to the sibling version select", async () => {
    const fixture = TestBed.createComponent(ResourceFilters);
    fixture.componentRef.setInput("value", emptyFilters());
    await fixture.whenStable();
    fixture.componentInstance.toggle("type");
    fixture.detectChanges();
    const checkbox = instance(
      host(fixture).querySelector('[role="dialog"] input[type="checkbox"]'),
      HTMLInputElement,
      "type checkbox",
    );
    const select = instance(
      host(fixture).querySelector("select"),
      HTMLSelectElement,
      "version select",
    );
    checkbox.dispatchEvent(
      new FocusEvent("focusout", { bubbles: true, relatedTarget: select }),
    );
    expect(fixture.componentInstance.open()).toBeNull();
  });

  it("keeps an open popover mounted when focus moves to a focusable ancestor", async () => {
    // Clicking a label text node (in any browser) or a button/checkbox (in Safari) blurs the
    // focused control to the nearest focusable ancestor, such as <main tabindex="-1">.
    const fixture = TestBed.createComponent(ResourceFilters);
    fixture.componentRef.setInput("value", emptyFilters());
    await fixture.whenStable();
    const main = document.createElement("main");
    main.tabIndex = -1;
    const element = host(fixture);
    const parent = element.parentNode;
    const nextSibling = element.nextSibling;
    main.append(element);
    document.body.append(main);
    try {
      for (const kind of ["type", "date"] as const) {
        fixture.componentInstance.toggle(kind);
        fixture.detectChanges();
        const control = instance(
          element.querySelector('[role="dialog"] button, [role="dialog"] input'),
          HTMLElement,
          `${kind} popover control`,
        );
        control.dispatchEvent(
          new FocusEvent("focusout", { bubbles: true, relatedTarget: main }),
        );
        expect(fixture.componentInstance.open()).toBe(kind);
      }
    } finally {
      if (parent) parent.insertBefore(element, nextSibling);
      main.remove();
    }
  });
});
