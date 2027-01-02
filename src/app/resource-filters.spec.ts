import { TestBed } from "@angular/core/testing";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Backend } from "./backend.service";
import { FilterDirectory } from "./filter-directory";
import { ListingFilters, emptyFilters } from "./listing-filters";
import { type ListingPlace, type MoreFilters, moreFilters } from "./more-filters";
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
    types: ["field"], modified: "custom", after: "2026-01-01", before: "2026-02-01", more: {},
  };
  const changed: ListingFilters = {
    types: ["template"], modified: "custom", after: "2026-03-01", before: "2026-04-01", more: {},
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

describe("The filters More filters adds", () => {
  const request = async (path: string) => ({
    data: path.startsWith("/templates/")
      ? { "@id": "t", "schema:name": "Clinical Study", properties: {} }
      : path === "/categories/tree"
        ? { "@id": "root", "schema:name": "CEDAR", currentUserPermissions: { capabilities: [] }, children: [] }
        : { resources: [], termSources: [], totalCount: 0 },
    etag: null,
  });
  /** The toolbar beside a page that takes each change, as the address does. */
  async function render(more: MoreFilters = {}, place: ListingPlace = {}, others: Partial<ListingFilters> = {}) {
    TestBed.configureTestingModule({
      providers: [
        { provide: Backend, useValue: { request, profile: { "@id": "u/me", homeFolderId: "home" }, config: {} } },
      ],
    });
    TestBed.inject(FilterDirectory).learn("template", "t", "Clinical Study");
    const fixture = TestBed.createComponent(ResourceFilters);
    const filters = fixture.componentInstance;
    const changes: ListingFilters[] = [];
    const take = (value: ListingFilters) => fixture.componentRef.setInput("value", value);
    take({ types: [], more, ...others });
    fixture.componentRef.setInput("place", place);
    filters.filtersChange.subscribe((value) => {
      changes.push(value);
      take(value);
    });
    const settle = async () => {
      for (let i = 0; i < 2; i++) {
        await fixture.whenStable();
        await new Promise((resolve) => setTimeout(resolve));
      }
      await fixture.whenStable();
    };
    await settle();
    const element = host(fixture);
    const text = (found: Element) => found.textContent!.trim();
    const button = (name: string) => [...element.querySelectorAll("button")].find((found) => text(found) === name)!;
    const click = async (name: string) => {
      button(name).click();
      await settle();
    };
    return {
      fixture, element, filters, changes, settle, button, click,
      dialog: () => element.querySelector("[role=dialog]")?.getAttribute("aria-label") ?? null,
      chips: () => [...element.querySelectorAll(".added")].map((chip) => text(chip.querySelector("button")!)),
      choose: async (id: string) => {
        filters.wide.set(true);
        await click("More filters");
        element.querySelector<HTMLElement>(`[data-filter="${id}"]`)!.click();
        await settle();
      },
      pick: async (name: string) => {
        const row = [...element.querySelectorAll("[role=dialog] label")].find((label) => text(label).startsWith(name))!;
        row.querySelector("input")!.click();
        await settle();
      },
      focused: () => text(document.activeElement!),
    };
  }

  it.each(["owner", "creator"])("fits the %s list below its focused field in a short window", async (kind) => {
    const f = await render();
    await f.choose(kind);
    const popup = f.element.querySelector<HTMLElement>("[role=dialog]")!;
    const body = popup.querySelector<HTMLElement>(".more-body")!;
    const picker = body.querySelector<HTMLElement>("cedar-group-picker")!;
    picker.querySelector("input")!.focus();
    const list = document.createElement("div");
    list.className = "options";
    picker.append(list);
    Object.defineProperty(body, "clientHeight", { value: 108 });
    Object.defineProperty(picker, "offsetHeight", { value: 250 });
    Object.defineProperty(list, "offsetHeight", { value: 200 });
    const reveal = vi.spyOn(picker, "scrollIntoView");
    vi.stubGlobal("innerHeight", 180);
    try {
      vi.spyOn(popup, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 8, 320, 164));
      f.filters.fitPopover();
      expect(popup.style.getPropertyValue("--filter-available-height")).toBe("164px");
      expect(picker.style.getPropertyValue("--filter-options-height")).toContain("50px");
      expect(reveal).toHaveBeenCalled();
    } finally {
      vi.unstubAllGlobals();
    }
  });
  it("leave the row as it was but for the one chip while none is set", async () => {
    const f = await render();
    expect(f.chips()).toEqual(["More filters"]);
    expect(f.element.querySelector(".clear")).toBeNull();
    expect(f.button("Clear filters")).toBeUndefined();
    expect(f.dialog()).toBeNull();
  });
  it.each(["Cancel", "Apply"])(
    "open from the menu under a chip of their own, which goes again on %s when nothing is chosen",
    async (how) => {
      const f = await render();
      await f.choose("status");
      expect(f.chips()).toEqual(["Status", "More filters"]);
      expect(f.dialog()).toBe("Filter by Status");
      await f.click(how);
      expect(f.chips()).toEqual(["More filters"]);
      expect(f.focused()).toBe("More filters");
      expect(f.changes).toEqual([]);
    },
  );
  it("drop a chip never set on a press elsewhere, and leave a set one as it was", async () => {
    const f = await render({ status: "draft" });
    await f.choose("openView");
    await f.pick("Enabled");
    document.body.click();
    await f.settle();
    expect(f.chips()).toEqual(["Draft", "More filters"]);
    await f.click("Draft");
    await f.pick("Published");
    document.body.click();
    await f.settle();
    expect(f.chips()).toEqual(["Draft", "More filters"]);
    expect(f.changes).toEqual([]);
  });
  it("stand in the order they were set, before More filters and Clear filters", async () => {
    const f = await render();
    await f.choose("status");
    await f.pick("Published");
    await f.click("Apply");
    expect(f.focused()).toBe("Published");
    await f.choose("owner");
    await f.pick("Me");
    await f.click("Apply");
    expect(f.chips()).toEqual(["Published", "Owner: Me", "More filters"]);
    expect(f.element.querySelector(".filters")!.lastElementChild!.textContent!.trim()).toBe("Clear filters");
    await f.click("Published");
    await f.pick("Draft");
    await f.click("Apply");
    expect(f.chips()).toEqual(["Draft", "Owner: Me", "More filters"]);
    expect(f.changes.at(-1)).toEqual({ types: [], more: { status: "draft", owner: ["me"] } });
  });
  it("open with the values they hold, from their row in the menu too", async () => {
    const f = await render({ status: "published", owner: ["me"] });
    await f.choose("status");
    expect(f.dialog()).toBe("Filter by Status");
    expect(f.chips()).toEqual(["Published", "Owner: Me", "More filters"]);
    expect([...f.element.querySelectorAll<HTMLInputElement>("[role=dialog] input")].map((input) => input.checked)).toEqual([
      false, true,
    ]);
    await f.click("Clear all");
    await f.click("Apply");
    expect(f.chips()).toEqual(["Owner: Me", "More filters"]);
  });
  it("clear one by one, and all at once with the standing ones", async () => {
    const f = await render({ status: "draft", owner: ["me"] }, {}, { types: ["field"] });
    const clear = f.element.querySelector<HTMLElement>('[data-chip="status"] .clear')!;
    expect(clear.getAttribute("aria-label")).toBe("Clear status filter");
    clear.focus();
    clear.click();
    await f.settle();
    expect(f.changes.at(-1)).toMatchObject({ types: ["field"], more: { owner: ["me"] } });
    expect(f.focused()).toBe("More filters");
    await f.click("Clear filters");
    expect(f.changes.at(-1)).toEqual(emptyFilters());
    expect(f.chips()).toEqual(["More filters"]);
  });
  it("ask for a template before its Yes/No answers, and open those once it is chosen", async () => {
    const f = await render();
    await f.choose("yesNo");
    expect(f.dialog()).toBe("Filter by Template");
    const body = () => instance(f.element.querySelector("cedar-more-filter-body"), HTMLElement, "filter body");
    const template = body();
    f.filters.editMore({ template: "t" });
    await f.settle();
    expect(body()).toBe(template);
    const warnings = vi.spyOn(console, "warn");
    try {
      await f.click("Apply");
      expect(warnings).not.toHaveBeenCalledWith(expect.stringContaining("NG0956"));
    } finally {
      warnings.mockRestore();
    }
    expect(f.dialog()).toBe("Filter by Yes/No answer");
    expect(body()).not.toBe(template);
    expect(f.element.querySelector("[role=dialog]")?.contains(document.activeElement)).toBe(true);
    expect(f.chips()).toEqual(["Template: Clinical Study", "Yes/No answer", "More filters"]);
    await f.click("Cancel");
    expect(f.chips()).toEqual(["Template: Clinical Study", "More filters"]);
  });
  it("forget the Yes/No answers asked for when no template was chosen for them", async () => {
    const f = await render();
    await f.choose("yesNo");
    await f.click("Cancel");
    expect(f.chips()).toEqual(["More filters"]);
    await f.choose("template");
    f.filters.editMore({ template: "t" });
    await f.settle();
    await f.click("Apply");
    expect(f.dialog()).toBeNull();
  });
  it("clear the Yes/No answers with their template", async () => {
    const f = await render({ template: "t", yesNo: [{ path: "/Frozen", answer: "true" }] });
    expect(f.chips()).toEqual(["Template: Clinical Study", "Frozen: Yes", "More filters"]);
    f.filters.clear("template");
    await f.settle();
    expect(f.chips()).toEqual(["More filters"]);
  });
  it("leave instances alone to choose in the Type filter beside a template", async () => {
    const f = await render({ template: "t" });
    await f.click("Type");
    const labels = [...f.element.querySelectorAll(".type-options label")];
    const offered = labels.filter((label) => !label.querySelector("input")!.disabled);
    expect(offered.map((label) => label.textContent!.trim())).toEqual(["Instance"]);
    expect(labels[0]!.querySelector(".reason")?.textContent).toBe("Not with Template");
  });
  it("name the folder they search, and the whole workspace once that is cleared", async () => {
    const f = await render({}, { folder: "home" });
    await f.choose("status");
    await f.pick("Draft");
    await f.click("Apply");
    expect(f.chips()).toEqual(["Folder: Home", "Draft", "More filters"]);
    f.filters.clear("folder");
    await f.settle();
    expect(f.chips()).toEqual(["Draft", "More filters"]);
    f.filters.clear("status");
    await f.settle();
    expect(f.chips()).toEqual(["More filters"]);
    expect(f.changes.at(-1)).toEqual({ types: [], more: {} });
  });
  it("reveals the focused toggle after both changes of menu size", async () => {
    const f = await render();
    await f.click("More filters");
    const toggle = f.button("Show all 18 filters");
    toggle.focus();
    toggle.scrollIntoView = vi.fn();
    for (const name of ["Show all 18 filters", "Show fewer"]) {
      await f.click(name);
      expect(document.activeElement).toBe(toggle);
      expect(toggle.scrollIntoView).toHaveBeenCalledWith({ block: "nearest", inline: "nearest" });
      vi.mocked(toggle.scrollIntoView).mockClear();
    }
  });
  it("stay listed in full while the page is open, once asked for", async () => {
    const f = await render();
    const rows = () => f.element.querySelectorAll("[data-filter]").length;
    await f.click("More filters");
    expect(rows()).toBe(10);
    await f.click("Show all 18 filters");
    expect(rows()).toBe(moreFilters.length);
    await f.click("More filters");
    expect(f.dialog()).toBeNull();
    await f.click("More filters");
    expect(rows()).toBe(moreFilters.length);
  });
  it("refuse a value the server would, and one that makes the request too long", async () => {
    const f = await render();
    await f.choose("answerCount");
    f.filters.editMore({ answerCount: { from: "4", to: "2" } });
    await f.settle();
    expect(instance(f.button("Apply"), HTMLButtonElement, "Apply").disabled).toBe(true);
    f.filters.apply();
    f.fixture.componentRef.setInput("fits", () => false);
    f.filters.editMore({ answerCount: { from: "2", to: "4" } });
    await f.settle();
    expect(f.element.querySelector(".problem")?.textContent).toBe("The filters are too long for one search.");
    f.filters.apply();
    expect(f.changes).toEqual([]);
  });
  it("keep Tab inside the popover, where a group of radio buttons is one stop", async () => {
    const f = await render({ status: "draft" });
    await f.click("Draft");
    const tab = (shiftKey: boolean) => {
      const event = new KeyboardEvent("keydown", { key: "Tab", shiftKey, bubbles: true, cancelable: true });
      document.activeElement!.dispatchEvent(event);
      return event.defaultPrevented;
    };
    const radio = f.element.querySelector<HTMLInputElement>("[role=dialog] input:checked")!;
    f.button("Apply").focus();
    expect(tab(false)).toBe(true);
    expect(document.activeElement).toBe(radio);
    expect(tab(true)).toBe(true);
    expect(f.focused()).toBe("Apply");
  });
});
