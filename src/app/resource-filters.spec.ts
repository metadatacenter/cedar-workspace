import { TestBed } from "@angular/core/testing";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ListingFilters, emptyFilters } from "./listing-filters";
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

describe("the two filters together", () => {
  const applied: ListingFilters = {
    types: ["field"], modified: "custom", after: "2026-01-01", before: "2026-02-01",
  };
  const changed: ListingFilters = {
    types: ["template"], modified: "custom", after: "2026-03-01", before: "2026-04-01",
  };
  const kinds = ["type", "date"] as const;
  const only = {
    type: { ...applied, types: changed.types },
    date: { ...applied, after: changed.after, before: changed.before },
  };
  const without = {
    type: { ...applied, types: [] },
    date: { ...applied, modified: undefined, after: undefined, before: undefined },
  };
  async function render(value = applied) {
    const fixture = TestBed.createComponent(ResourceFilters);
    fixture.componentRef.setInput("value", value);
    const changes: ListingFilters[] = [];
    fixture.componentInstance.filtersChange.subscribe((change) => changes.push(change));
    await fixture.whenStable();
    const chips = [...host(fixture).querySelectorAll<HTMLElement>("cedar-filter-chip button:not(.clear)")];
    return { fixture, filters: fixture.componentInstance, changes, chips };
  }

  it.each(kinds)("applies the %s filter and leaves the other as it is", async (kind) => {
    const f = await render();
    f.filters.toggle(kind);
    f.filters.draft.set(changed);
    f.filters.apply();
    expect(f.changes).toEqual([only[kind]]);
    expect(f.filters.open()).toBeNull();
  });

  it.each(kinds)("clears the %s filter's own choice in its popover", async (kind) => {
    const f = await render();
    f.filters.toggle(kind);
    expect(f.filters.draft()).toEqual(applied);
    f.filters.clearDraft();
    expect(f.filters.draft()).toEqual(without[kind]);
    expect(f.changes).toEqual([]);
  });

  it.each(kinds)("closes the %s popover from its chip and returns focus to it", async (kind) => {
    const f = await render();
    f.filters.toggle(kind);
    await f.fixture.whenStable();
    f.filters.toggle(kind);
    expect(f.filters.open()).toBeNull();
    expect(document.activeElement).toBe(f.chips[kinds.indexOf(kind)]);
  });

  it.each(kinds)("moves focus to the %s chip when that filter is cleared, though another is open", async (kind) => {
    const f = await render();
    f.filters.toggle(kind === "date" ? "type" : "date");
    await f.fixture.whenStable();
    f.filters.clear(kind);
    expect(document.activeElement).toBe(f.chips[kinds.indexOf(kind)]);
    expect(f.filters.open()).toBeNull();
  });

  it("leaves focus where it is when a filter is cleared from elsewhere", async () => {
    const f = await render();
    const elsewhere = document.body.appendChild(document.createElement("button"));
    try {
      elsewhere.focus();
      f.filters.clear("type");
      expect(document.activeElement).toBe(elsewhere);
    } finally {
      elsewhere.remove();
    }
  });

  it("refuses a range that ends before it starts, and lets the other filter apply beside one", async () => {
    const f = await render();
    const backwards = { ...changed, after: "2026-04-01", before: "2026-03-01" };
    f.filters.toggle("date");
    f.filters.draft.set(backwards);
    f.filters.apply();
    expect(f.changes).toEqual([]);
    expect(f.filters.open()).toBe("date");
    f.filters.toggle("type");
    f.filters.draft.set(backwards);
    f.filters.apply();
    expect(f.changes).toEqual([only.type]);
  });

  it.each([
    [{ after: "2026-03-01", before: undefined }, "custom"],
    [{ after: undefined, before: "2026-04-01" }, "custom"],
    [{ after: undefined, before: undefined }, undefined],
  ])("keeps a date filter only while it has a date: %o", async (dates, modified) => {
    const f = await render();
    f.filters.toggle("date");
    f.filters.draft.set({ ...changed, ...dates });
    f.filters.apply();
    expect(f.changes).toEqual([{ ...applied, ...dates, modified }]);
  });

  it("closes an open popover on Escape even after focus moves to an ancestor", async () => {
    const f = await render();
    f.filters.toggle("date");
    f.fixture.detectChanges();
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
    expect(f.filters.open()).toBeNull();
  });

  it("keeps showing a version just chosen when the parent takes it", async () => {
    const f = await render();
    const select = instance(host(f.fixture).querySelector("select"), HTMLSelectElement, "version select");
    f.filters.versionChange.subscribe((version) => f.fixture.componentRef.setInput("version", version));
    select.value = "latest";
    select.dispatchEvent(new Event("change"));
    expect(select.value).toBe("latest");
    f.fixture.detectChanges();
    expect(select.value).toBe("latest");
    expect(host(f.fixture).querySelector(".version-choice-label")?.textContent).toContain("Latest version");
  });

  it("resets the version select when the parent refuses the change", async () => {
    const f = await render();
    const select = instance(host(f.fixture).querySelector("select"), HTMLSelectElement, "version select");
    select.value = "latest";
    select.dispatchEvent(new Event("change"));
    f.fixture.detectChanges();
    expect(select.value).toBe("all");
  });
});
