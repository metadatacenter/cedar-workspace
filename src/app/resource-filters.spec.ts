import { TestBed } from "@angular/core/testing";
import { TranslateService } from "@ngx-translate/core";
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

  it("is renamed when the translations change", async () => {
    const f = await render(emptyFilters());
    expect(f.filters.categoryLabel()).toBe("Category");
    TestBed.inject(TranslateService).setTranslation("en", { Filters: { Category: "Subject" } }, true);
    expect(f.filters.categoryLabel()).toBe("Subject");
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

  /** A read of the categories that the test answers, as many times as the filter asks. */
  function heldReads() {
    const reads: { answer: (data: unknown) => void; refuse: (error: unknown) => void; signal: AbortSignal }[] = [];
    const request = vi.fn(
      (...[, , , , signal]: [string, string, undefined, undefined, AbortSignal]) =>
        new Promise<{ data: unknown; etag: null }>((resolve, reject) =>
          reads.push({ answer: (data) => resolve({ data, etag: null }), refuse: reject, signal }),
        ),
    );
    return { reads, request };
  }

  it("says nothing of a category until the read that would place it is answered", async () => {
    const { reads, request } = heldReads();
    const f = await render({ types: [], category: "assay" }, request);
    expect(request.mock.calls[0]?.slice(0, 4)).toEqual(["/categories/tree", "GET", undefined, undefined]);
    expect(f.filters.categoryLabel()).toBe("Category");
    reads[0]?.answer(node("root", "CEDAR"));
    await f.fixture.whenStable();
    expect(f.filters.categoryLabel()).toBe("Unknown category");
    f.filters.toggle("category");
    expect(f.filters.categoryLabel()).toBe("Category");
    reads[1]?.answer(tree());
    await f.fixture.whenStable();
    expect(f.filters.categoryLabel()).toBe("Biology / Assay");
  });

  it("is called Category when none is chosen", async () => {
    const f = await render(emptyFilters());
    f.filters.toggle("category");
    await f.fixture.whenStable();
    expect(f.filters.categoryLabel()).toBe("Category");
  });

  it("is called Category when the read that would place the chosen one is refused", async () => {
    const f = await render({ types: [], category: "assay" }, vi.fn().mockRejectedValue(new Error("Not now")));
    expect(f.filters.categoryLabel()).toBe("Category");
    expect(f.filters.categoryError()).toBe("Not now");
    expect(f.filters.readingCategories()).toBe(false);
  });

  it("names the whole tree when the address names its root", async () => {
    const f = await render({ types: [], category: "root" });
    expect(f.filters.categoryLabel()).toBe("All categories");
  });

  it("uses the last read asked for, whatever an earlier one answers", async () => {
    const { reads, request } = heldReads();
    const f = await render(emptyFilters(), request);
    f.filters.toggle("category");
    f.filters.close();
    f.filters.toggle("category");
    expect(reads.map(({ signal }) => signal.aborted)).toEqual([true, false]);
    reads[0]?.answer(node("root", "Older"));
    await f.fixture.whenStable();
    expect(f.filters.categories()).toBeNull();
    expect(f.filters.readingCategories()).toBe(true);
    reads[1]?.answer(tree());
    await f.fixture.whenStable();
    expect(f.filters.categories()?.["schema:name"]).toBe("CEDAR");
    expect(f.filters.readingCategories()).toBe(false);
  });

  it("does not report the failure of a read that another replaced", async () => {
    const { reads, request } = heldReads();
    const f = await render(emptyFilters(), request);
    f.filters.toggle("category");
    f.filters.close();
    f.filters.toggle("category");
    reads[0]?.refuse(new Error("Older"));
    await f.fixture.whenStable();
    expect(f.filters.categoryError()).toBe("");
    expect(f.filters.readingCategories()).toBe(true);
  });

  it("ends its read when the filters leave the page", async () => {
    const { reads, request } = heldReads();
    const f = await render(emptyFilters(), request);
    f.filters.toggle("category");
    f.fixture.destroy();
    expect(reads[0]?.signal.aborted).toBe(true);
  });

  it("opens on every category, whatever was searched for before", async () => {
    const f = await render(emptyFilters());
    f.filters.toggle("category");
    f.filters.categoryQuery.set("assay");
    f.filters.close();
    f.filters.toggle("category");
    expect(f.filters.categoryQuery()).toBe("");
  });
});

describe("the three filters together", () => {
  const applied: ListingFilters = {
    types: ["field"], modified: "custom", after: "2026-01-01", before: "2026-02-01", category: "biology",
  };
  const changed: ListingFilters = {
    types: ["template"], modified: "custom", after: "2026-03-01", before: "2026-04-01", category: "archive",
  };
  const kinds = ["type", "date", "category"] as const;
  const only = {
    type: { ...applied, types: changed.types },
    date: { ...applied, after: changed.after, before: changed.before },
    category: { ...applied, category: changed.category },
  };
  const without = {
    type: { ...applied, types: [] },
    date: { ...applied, modified: undefined, after: undefined, before: undefined },
    category: { ...applied, category: undefined },
  };
  async function render(value = applied) {
    TestBed.configureTestingModule({
      providers: [{ provide: Backend, useValue: { request: vi.fn().mockResolvedValue({ data: tree(), etag: null }) } }],
    });
    const fixture = TestBed.createComponent(ResourceFilters);
    fixture.componentRef.setInput("value", value);
    const changes: ListingFilters[] = [];
    fixture.componentInstance.filtersChange.subscribe((change) => changes.push(change));
    await fixture.whenStable();
    const chips = [...host(fixture).querySelectorAll<HTMLElement>("cedar-filter-chip button:not(.clear)")];
    return { fixture, filters: fixture.componentInstance, changes, chips };
  }

  it.each(kinds)("applies the %s filter and leaves the others as they are", async (kind) => {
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
      f.filters.clear("category");
      expect(document.activeElement).toBe(elsewhere);
    } finally {
      elsewhere.remove();
    }
  });

  it("refuses a range that ends before it starts, and lets the other filters apply beside one", async () => {
    const f = await render();
    const backwards = { ...changed, after: "2026-04-01", before: "2026-03-01" };
    f.filters.toggle("date");
    f.filters.draft.set(backwards);
    f.filters.apply();
    expect(f.changes).toEqual([]);
    expect(f.filters.open()).toBe("date");
    f.filters.toggle("category");
    f.filters.draft.set(backwards);
    f.filters.apply();
    expect(f.changes).toEqual([only.category]);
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
});
