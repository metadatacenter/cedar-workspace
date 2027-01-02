import { TestBed } from "@angular/core/testing";
import { afterEach, beforeEach, describe, it, expect, vi } from "vitest";
import { FindOptions, GroupPicker, PickerOption, searchDelay } from "./group-picker";
import { deferredCall } from "../testing/deferred";
import { defined } from "../testing/defined";
import { host } from "../testing/host";
import { instance } from "../testing/instance";

describe("Group picker", () => {
  for (const clearOnPick of [false, true]) {
    it(`keeps the view and selection consistent when input and Enter share a render, clear=${clearOnPick}`, async () => {
      const fixture = TestBed.createComponent(GroupPicker);
      fixture.componentRef.setInput("clearOnPick", clearOnPick);
      fixture.componentRef.setInput("options", [
        { id: "team", label: "Research team" },
      ]);
      const selected = vi.fn();
      const changed = vi.fn();
      fixture.componentInstance.picked.subscribe(selected);
      fixture.componentInstance.valueChange.subscribe(changed);
      await fixture.whenStable();
      const input = instance(host(fixture).querySelector("input"), HTMLInputElement, "group input");
      input.value = "Research";
      input.dispatchEvent(new Event("input"));
      input.dispatchEvent(
        new KeyboardEvent("keydown", { key: "Enter", cancelable: true }),
      );
      await fixture.whenStable();
      expect(selected.mock.calls).toEqual([["team"]]);
      expect(changed.mock.calls).toEqual([[""], ["team"]]);
      expect(input.value).toBe(clearOnPick ? "" : "Research team");
      expect(fixture.componentInstance.open).toBe(false);
    });
  }
  it("returns the inline list to its first match when deleting text after arrow navigation", async () => {
    const fixture = TestBed.createComponent(GroupPicker);
    const picker = host(fixture);
    picker.classList.add("inline");
    fixture.componentRef.setInput("options", [
      { id: "1", label: "Test User 1" },
      { id: "2", label: "Test User 2" },
    ]);
    await fixture.whenStable();
    const input = picker.querySelector("input")!;
    input.value = "Test";
    input.dispatchEvent(new Event("input"));
    await fixture.whenStable();
    const popup = picker.querySelector<HTMLElement>(".options")!;
    const rows = popup.querySelectorAll<HTMLElement>('[role="option"]');
    const reveal = vi.spyOn(rows[1]!, "scrollIntoView");
    input.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown" }));
    await fixture.whenStable();
    expect(reveal).toHaveBeenCalledWith({ block: "nearest" });
    rows[0]!.dispatchEvent(new PointerEvent("pointermove", { movementX: 0, movementY: 0 }));
    await fixture.whenStable();
    expect(rows[1]!.getAttribute("aria-selected")).toBe("true");
    rows[0]!.dispatchEvent(new PointerEvent("pointermove", { movementY: 5 }));
    await fixture.whenStable();
    expect(rows[0]!.getAttribute("aria-selected")).toBe("true");
    input.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown" }));
    popup.scrollTop = 36;
    input.value = "Tes";
    input.dispatchEvent(new Event("input"));
    await fixture.whenStable();
    expect(popup.scrollTop).toBe(0);
    expect(rows[0]!.getAttribute("aria-selected")).toBe("true");
  });
  it("takes the next name over the one chosen, without offering that one again", async () => {
    const fixture = TestBed.createComponent(GroupPicker);
    fixture.componentRef.setInput("options", [{ id: "team", label: "Research team" }]);
    document.body.append(host(fixture));
    fixture.componentInstance.choose({ id: "team", label: "Research team" });
    fixture.componentRef.setInput("value", "team");
    await fixture.whenStable();
    const input = instance(host(fixture).querySelector("input"), HTMLInputElement, "group input");
    fixture.componentInstance.readyForNext();
    await fixture.whenStable();
    expect(document.activeElement).toBe(input);
    expect([input.selectionStart, input.selectionEnd]).toEqual([0, "Research team".length]);
    expect(fixture.componentInstance.open).toBe(false);
    host(fixture).remove();
  });
  it("requires a selected result and supports keyboard selection and clearing after a successful add", async () => {
    const fixture = TestBed.createComponent(GroupPicker);
    fixture.componentRef.setInput("id", "member");
    fixture.componentRef.setInput("label", "Add a member");
    fixture.componentRef.setInput("options", [
      { id: "1", label: "Test User 1" },
      { id: "2", label: "Test User 2" },
    ]);
    const selected = vi.fn();
    fixture.componentInstance.valueChange.subscribe(selected);
    await fixture.whenStable();
    const input = instance(host(fixture).querySelector("input"), HTMLInputElement, "group input");
    expect(defined(host(fixture).querySelector("label"), "label").htmlFor).toBe(input.id);
    input.value = "User 2";
    input.dispatchEvent(new Event("input"));
    await fixture.whenStable();
    expect(selected).toHaveBeenLastCalledWith("");
    expect(
      host(fixture).querySelectorAll('[role="option"]').length,
    ).toBe(1);
    input.dispatchEvent(
      new KeyboardEvent("keydown", { key: "Enter", cancelable: true }),
    );
    await fixture.whenStable();
    expect(selected).toHaveBeenLastCalledWith("2");
    expect(input.value).toBe("Test User 2");
    fixture.componentRef.setInput("value", "2");
    await fixture.whenStable();
    fixture.componentRef.setInput("value", "");
    await fixture.whenStable();
    expect(input.value).toBe("");
  });
  it("clears a group search after selection without losing the selected identifier", async () => {
    const fixture = TestBed.createComponent(GroupPicker);
    fixture.componentRef.setInput("clearOnPick", true);
    const selected = vi.fn();
    fixture.componentInstance.picked.subscribe(selected);
    fixture.componentInstance.choose({ id: "team", label: "Team" });
    await fixture.whenStable();
    expect(selected).toHaveBeenCalledWith("team");
    expect(fixture.componentInstance.query).toBe("");
  });
});

describe("Group picker that searches", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());
  const none = "No matches found.";
  const ann = { id: "ann", label: "Ann Abbott" };
  const zoe = { id: "zoe", label: "Zoë Annand" };
  const group = { id: "group", label: "Mannheim (group)" };

  function rig(options: PickerOption[] = [group]) {
    const fixture = TestBed.createComponent(GroupPicker);
    const find = vi.fn<FindOptions>().mockResolvedValue([]);
    const failed: string[] = [];
    const chosen: string[] = [];
    fixture.componentInstance.failed.subscribe((message) => failed.push(message));
    fixture.componentInstance.picked.subscribe((id) => chosen.push(id));
    fixture.componentRef.setInput("options", options);
    fixture.componentRef.setInput("find", find);
    fixture.detectChanges();
    const el = host(fixture);
    const input = instance(el.querySelector("input"), HTMLInputElement, "picker input");
    const type = (value: string) => {
      input.value = value;
      input.dispatchEvent(new Event("input"));
      fixture.detectChanges();
    };
    const settle = async (ms = searchDelay) => {
      await vi.advanceTimersByTimeAsync(ms);
      fixture.detectChanges();
    };
    const key = (name: string) => {
      const event = new KeyboardEvent("keydown", { key: name, cancelable: true });
      input.dispatchEvent(event);
      fixture.detectChanges();
      return event;
    };
    const listed = () =>
      Array.from(el.querySelectorAll('[role="option"]'), (option) => option.textContent?.trim());
    const active = () => el.querySelector('[aria-selected="true"]')?.textContent?.trim();
    const text = () => el.textContent ?? "";
    return { fixture, find, failed, chosen, input, type, settle, key, listed, active, text };
  }

  it("searches once typing pauses, for the last text only", async () => {
    const { find, type, settle } = rig();
    type("a");
    await settle(searchDelay - 1);
    type("an");
    await settle(searchDelay - 1);
    expect(find).not.toHaveBeenCalled();
    await settle(1);
    expect(find.mock.calls.map(([text]) => text)).toEqual(["an"]);
  });
  it("lists groups at once and the users found in one alphabetical list", async () => {
    const { find, type, settle, listed } = rig();
    find.mockResolvedValue([zoe, ann]);
    type("ann");
    expect(listed()).toEqual(["Mannheim (group)"]);
    await settle();
    expect(listed()).toEqual(["Ann Abbott", "Mannheim (group)", "Zoë Annand"]);
  });
  it("lists ten at most", async () => {
    const { find, type, settle, listed } = rig();
    find.mockResolvedValue(Array.from({ length: 14 }, (_, i) => ({ id: "u" + i, label: "Ann " + (10 + i) })));
    type("ann");
    await settle();
    expect(listed()).toHaveLength(10);
    expect(listed().at(-1)).toBe("Ann 19");
  });
  it("lists a name typed in another order, after any that hold the text as typed", () => {
    const { type, listed } = rig([
      { id: "1", label: "Lee Kim" }, { id: "2", label: "Kim Leeds" }, { id: "3", label: "Bo Park" },
    ]);
    type("kim lee");
    expect(listed()).toEqual(["Kim Leeds", "Lee Kim"]);
  });
  it("says there are no matches only once the search has answered", async () => {
    const { find, type, settle, text } = rig([]);
    const answer = deferredCall<PickerOption[]>("search");
    find.mockImplementation(answer.answer);
    type("nobody");
    expect(text()).not.toContain(none);
    await settle();
    expect(answer.called()).toBe(true);
    expect(text()).not.toContain(none);
    answer.resolve([]);
    await settle(0);
    expect(text()).toContain(none);
    type("nobody else");
    expect(text()).not.toContain(none);
  });
  it("cancels a superseded search and ignores its late answer", async () => {
    const { find, type, settle, listed, failed } = rig();
    const [first, second] = [deferredCall<PickerOption[]>("first"), deferredCall<PickerOption[]>("second")];
    find.mockImplementationOnce(first.answer).mockImplementationOnce(second.answer);
    type("an");
    await settle();
    type("ann a");
    expect(find.mock.calls[0]?.[1].aborted).toBe(true);
    await settle();
    second.resolve([ann]);
    await settle(0);
    first.resolve([zoe, { id: "late", label: "Ann Archer" }]);
    await settle(0);
    expect(listed()).toEqual(["Ann Abbott"]);
    type("ann");
    await settle();
    expect(failed.every((message) => message === "")).toBe(true);
  });
  it("ignores the failure of a superseded search", async () => {
    const { find, type, settle, failed } = rig();
    const first = deferredCall<PickerOption[]>("first");
    find.mockImplementationOnce(first.answer);
    type("an");
    await settle();
    type("ann");
    first.reject(new DOMException("aborted", "AbortError"));
    await settle();
    expect(failed.join("")).toBe("");
  });
  it("reports a failed search, claims no empty result, and searches again on focus", async () => {
    const { find, type, settle, text, failed, input, listed } = rig([]);
    find.mockRejectedValueOnce(new Error("Directory unavailable")).mockResolvedValueOnce([ann]);
    type("ann");
    await settle();
    expect(failed.at(-1)).toBe("Directory unavailable");
    expect(text()).not.toContain(none);
    input.dispatchEvent(new Event("blur"));
    input.dispatchEvent(new Event("focus"));
    expect(failed.at(-1)).toBe("");
    await settle();
    expect(listed()).toEqual(["Ann Abbott"]);
  });
  it("narrows what a shorter text found while a longer one is searched for", async () => {
    const { find, type, settle, listed } = rig([]);
    find.mockResolvedValueOnce([ann, zoe]);
    type("ann");
    await settle();
    type("annand");
    expect(listed()).toEqual(["Zoë Annand"]);
  });
  it("has Enter wait for the answer unless the person moved to an option", async () => {
    const { find, type, settle, key, chosen, listed } = rig();
    find.mockResolvedValue([ann]);
    type("ann");
    expect(key("Enter").defaultPrevented).toBe(true);
    expect(chosen).toEqual([]);
    await settle();
    expect(chosen).toEqual(["ann"]);
    expect(listed()).toEqual([]);
    type("ann");
    key("ArrowDown");
    key("ArrowDown");
    key("Enter");
    expect(chosen).toEqual(["ann", "group"]);
  });
  it("forgets an Enter once the person types on, closes the list or leaves, or the search fails", async () => {
    for (const change of ["type", "Escape", "blur", "failure"]) {
      const { find, type, settle, key, chosen, input } = rig();
      if (change === "failure") find.mockRejectedValueOnce(new Error("unavailable"));
      find.mockResolvedValue([ann]);
      type("ann");
      key("Enter");
      if (change === "type") type("ann a");
      if (change === "Escape") key("Escape");
      if (change === "blur") input.dispatchEvent(new Event("blur"));
      await settle();
      input.dispatchEvent(new Event("focus"));
      await settle();
      expect(chosen, change).toEqual([]);
    }
  });
  it("keeps the option the person moved to when the answer arrives, and otherwise the first", async () => {
    const { find, type, settle, key, active } = rig();
    find.mockResolvedValue([ann]);
    type("m");
    key("ArrowDown");
    find.mockResolvedValue([{ id: "adam", label: "Adam" }]);
    await settle();
    expect(active()).toBe("Mannheim (group)");
    type("a");
    await settle();
    expect(active()).toBe("Adam");
  });
  it("drops a move and an Enter that came before it, each when the other key follows", async () => {
    const { find, type, settle, key, active, chosen } = rig();
    find.mockResolvedValue([ann]);
    // Arrows after Enter: the person is looking through the list, so the answer chooses nobody.
    type("ann");
    key("Enter");
    key("ArrowDown");
    await settle();
    expect(chosen).toEqual([]);
    expect(active()).toBe("Mannheim (group)");
    // Typing after an arrow: Enter waits for the new text's best match again.
    type("an");
    key("ArrowDown");
    type("ann");
    find.mockResolvedValue([{ id: "abe", label: "Abe Hanna" }, { id: "anna", label: "Aanna" }]);
    key("Enter");
    expect(chosen).toEqual([]);
    await settle();
    expect(chosen).toEqual(["anna"]);
  });
  it("drops the people an earlier search found when a later one fails, and keeps the groups", async () => {
    const { find, type, settle, listed } = rig();
    find.mockResolvedValueOnce([ann]).mockRejectedValueOnce(new Error("unavailable"));
    type("an");
    await settle();
    expect(listed()).toEqual(["Ann Abbott", "Mannheim (group)"]);
    type("ann");
    await settle();
    expect(listed()).toEqual(["Mannheim (group)"]);
  });
  it("drops a search when the person chooses, clears the text, leaves or closes the screen", async () => {
    for (const leave of ["choose", "clear", "blur", "destroy"]) {
      const { find, type, settle, input, fixture, text } = rig();
      type("ann");
      await settle();
      type("mann");
      if (leave === "choose") fixture.componentInstance.choose(group);
      if (leave === "clear") type("  ");
      if (leave === "blur") input.dispatchEvent(new Event("blur"));
      if (leave === "destroy") fixture.destroy();
      await vi.advanceTimersByTimeAsync(searchDelay * 2);
      expect(find, leave).toHaveBeenCalledTimes(1);
      if (leave === "clear") expect(text()).not.toContain(none);
    }
  });
  it("forgets whom it found when other people are left out, and searches again on focus", async () => {
    const { find, type, settle, input, fixture, listed } = rig([]);
    find.mockResolvedValue([ann]);
    type("ann");
    await settle();
    input.dispatchEvent(new Event("blur"));
    const next = vi.fn<FindOptions>().mockResolvedValue([zoe]);
    fixture.componentRef.setInput("find", next);
    fixture.detectChanges();
    input.dispatchEvent(new Event("focus"));
    fixture.detectChanges();
    expect(listed()).toEqual([]);
    await settle();
    expect(listed()).toEqual(["Zoë Annand"]);
  });
});
