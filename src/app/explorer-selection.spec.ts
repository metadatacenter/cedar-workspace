import { Component, signal } from "@angular/core";
import { TestBed } from "@angular/core/testing";
import { describe, expect, it, vi } from "vitest";
import { ExplorerSelection, selectionRange } from "./explorer-selection";
import { host } from "../testing/host";
import { defined } from "../testing/defined";

@Component({
  imports: [ExplorerSelection],
  template: `
    <div cedarExplorerSelection [gridView]="true" [selection]="selection()" (selectionChange)="selection.set($event)">
      @for (id of ids; track id) {
        <div class="explorer-item" tabindex="0" [attr.data-resource-id]="id">Item {{ id }}</div>
      }
    </div>
  `,
})
class GridHost {
  readonly ids = Array.from({ length: 12 }, (_, i) => `item-${i}`);
  readonly selection = signal<string[]>([]);
}
describe("displayed-page selection", () => {
  it("extends a range in either direction using the current sort order", () => {
    expect(selectionRange(["c", "a", "b"], "b", "c")).toEqual(["c", "a", "b"]);
    expect(selectionRange(["c", "a", "b"], "c", "a")).toEqual(["c", "a"]);
  });
  it("does not select another page when its old anchor disappeared", () => {
    expect(selectionRange(["d", "e"], "a", "e")).toEqual(["e"]);
  });
  it("selects only the end when the end is not on the page", () => {
    expect(selectionRange(["a", "b"], "a", "z")).toEqual(["z"]);
    expect(selectionRange(["a", "b"], "y", "z")).toEqual(["z"]);
    expect(selectionRange(["e", "d"], "a", "e")).toEqual(["e"]);
  });
});

describe("ExplorerSelection grid navigation", () => {
  it("stops measuring card rows after the first wrapped card", () => {
    const fixture = TestBed.createComponent(GridHost);
    fixture.detectChanges();
    const items = [...host(fixture).querySelectorAll<HTMLElement>(".explorer-item")];
    const spies = items.map((el, idx) =>
      vi.spyOn(el, "getBoundingClientRect").mockReturnValue({
        top: Math.floor(idx / 4) * 120,
        bottom: Math.floor(idx / 4) * 120 + 106,
        left: (idx % 4) * 260,
        right: (idx % 4) * 260 + 245,
        width: 245,
        height: 106,
        x: (idx % 4) * 260,
        y: Math.floor(idx / 4) * 120,
        toJSON: () => ({}),
      }),
    );

    const first = defined(items[0], "first item");
    first.focus();
    first.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true }));
    expect(fixture.componentInstance.selection()).toEqual(["item-4"]);
    // Columns=4 stops reading rects at index 4 (5 cards measured out of 12).
    const measured = spies.filter((s) => s.mock.calls.length > 0).length;
    expect(measured).toBe(5);
  });
});

describe("ExplorerSelection presses on the list's own scrollbar", () => {
  function scroller(clientLeft: number) {
    const fixture = TestBed.createComponent(GridHost);
    fixture.detectChanges();
    const list = defined(host(fixture).querySelector<HTMLElement>("[cedarExplorerSelection]"), "list");
    // The list is 1000 by 500 pixels, and a 15 pixel vertical scrollbar takes one side of it.
    vi.spyOn(list, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 0, 1000, 500));
    Object.defineProperty(list, "clientLeft", { value: clientLeft });
    Object.defineProperty(list, "clientTop", { value: 0 });
    Object.defineProperty(list, "clientWidth", { value: 985 });
    Object.defineProperty(list, "clientHeight", { value: 500 });
    fixture.componentInstance.selection.set(["item-1", "item-2"]);
    fixture.detectChanges();
    const press = (clientX: number) => {
      list.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, button: 0, clientX, clientY: 300 }));
      window.dispatchEvent(new PointerEvent("pointerup", { bubbles: true, clientX, clientY: 300 }));
    };
    return { selection: fixture.componentInstance.selection, press };
  }

  it("keeps the selection when the scrollbar on the right is pressed", () => {
    const { selection, press } = scroller(0);
    press(990);
    expect(selection()).toEqual(["item-1", "item-2"]);
    press(500);
    expect(selection()).toEqual([]);
  });

  it("keeps the selection when a right-to-left list's scrollbar on the left is pressed", () => {
    const { selection, press } = scroller(15);
    press(5);
    expect(selection()).toEqual(["item-1", "item-2"]);
    press(500);
    expect(selection()).toEqual([]);
  });
});
