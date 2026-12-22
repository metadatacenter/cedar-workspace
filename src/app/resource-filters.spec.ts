import { TestBed } from "@angular/core/testing";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Backend } from "./backend.service";
import type { CategoryNode } from "./category";
import { ListingFilters, emptyFilters } from "./listing-filters";
import { ResourceFilters } from "./resource-filters";
import { host } from "../testing/host";
import { instance } from "../testing/instance";

describe("Workspace filter popover", () => {
  afterEach(() => vi.useRealTimers());

  for (const kind of ["type", "date", "category"] as const)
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

const node = (id: string, name: string, children: CategoryNode[] = []): CategoryNode => ({
  "@id": id,
  "schema:name": name,
  currentUserPermissions: { capabilities: ["readCategory"] },
  children,
});
const tree = () => node("root", "CEDAR", [node("biology", "Biology", [node("assay", "Assay")]), node("archive", "Archive")]);

describe("the category filter", () => {
  async function render(value: ListingFilters, request = vi.fn().mockResolvedValue({ data: tree(), etag: null })) {
    TestBed.configureTestingModule({ providers: [{ provide: Backend, useValue: { request } }] });
    const fixture = TestBed.createComponent(ResourceFilters);
    fixture.componentRef.setInput("value", value);
    const changes: ListingFilters[] = [];
    fixture.componentInstance.filtersChange.subscribe((change) => changes.push(change));
    await fixture.whenStable();
    return { fixture, el: host(fixture), filters: fixture.componentInstance, request, changes };
  }

  it("reads the categories only when one is chosen or the filter is opened", async () => {
    const f = await render({ types: ["field"], modified: "week" });
    expect(f.request).not.toHaveBeenCalled();
    f.filters.toggle("type");
    expect(f.request).not.toHaveBeenCalled();
    f.filters.toggle("category");
    expect(f.request).toHaveBeenCalledOnce();
  });

  it("names a category from the address by its path", async () => {
    const f = await render({ types: [], category: "assay" });
    expect(f.filters.categoryLabel()).toBe("Biology / Assay");
  });

  it("says that a category which is gone is unknown", async () => {
    const f = await render({ types: [], category: "deleted" });
    expect(f.request).toHaveBeenCalledOnce();
    expect(f.filters.categoryLabel()).toBe("Unknown category");
  });

  it("keeps the other filters when a category is applied, and when it is cleared", async () => {
    const others: ListingFilters = { types: ["field"], modified: "week" };
    const f = await render(others);
    f.filters.toggle("category");
    await f.fixture.whenStable();
    f.filters.selectCategory("biology");
    f.filters.apply();
    expect(f.changes.at(-1)).toMatchObject({ ...others, category: "biology" });
    f.fixture.componentRef.setInput("value", { ...others, category: "biology" });
    f.filters.clear("category");
    expect(f.changes.at(-1)).toEqual({ ...others, category: undefined });
  });

  it("keeps the category when the type or the date is cleared, and drops it with them all", async () => {
    const f = await render({ types: ["field"], modified: "custom", after: "2026-01-01", category: "biology" });
    f.filters.clear("date");
    expect(f.changes.at(-1)).toEqual({ types: ["field"], category: "biology" });
    f.filters.clear("type");
    expect(f.changes.at(-1)).toMatchObject({ types: [], modified: "custom", category: "biology" });
    f.filters.clear();
    expect(f.changes.at(-1)).toEqual({ types: [] });
  });

  it("asks for no category when the whole tree is chosen", async () => {
    const f = await render({ types: [], category: "biology" });
    f.filters.toggle("category");
    await f.fixture.whenStable();
    f.filters.selectCategory("root");
    f.filters.apply();
    expect(f.changes.at(-1)?.category).toBeUndefined();
  });

  it.each([
    ["refused", vi.fn().mockRejectedValue(new Error("Not now"))],
    ["malformed", vi.fn().mockResolvedValue({ data: { "@id": "root" }, etag: null })],
  ])("offers to read %s categories again and focuses the search", async (_, request) => {
    const f = await render(emptyFilters(), request);
    f.filters.toggle("category");
    await f.fixture.whenStable();
    expect(f.el.querySelector('[role="alert"]')?.textContent).toBeTruthy();
    request.mockResolvedValue({ data: tree(), etag: null });
    document.body.append(f.el);
    const retry = instance(f.el.querySelector(".category-body button"), HTMLButtonElement, "retry");
    retry.click();
    await f.fixture.whenStable();
    expect(f.el.querySelector('[role="alert"]')).toBeNull();
    expect(f.el.querySelectorAll('[role="treeitem"]')).toHaveLength(3);
    expect(document.activeElement).toBe(f.el.querySelector(".category-search input"));
  });
});
