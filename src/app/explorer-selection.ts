import { rowPopups } from "./menu-focus";
import {
  AfterViewInit,
  Directive,
  ElementRef,
  EventEmitter,
  HostListener,
  Input,
  OnDestroy,
  Output,
  inject,
} from "@angular/core";

export function selectionRange(order: string[], anchor: string, end: string) {
  const a = order.indexOf(anchor),
    b = order.indexOf(end);
  return a < 0 || b < 0
    ? [end]
    : order.slice(Math.min(a, b), Math.max(a, b) + 1);
}

/** A drag across empty space, with each item's position when it began. */
interface MarqueeDrag {
  x: number;
  y: number;
  last: [number, number];
  items: [HTMLElement, DOMRect][];
  done: AbortController;
  // Whether the press clears the selection when it ends. A touch leaves the selection alone until
  // then, since it may begin a scroll.
  clearsOnRelease: boolean;
}

// Mouse events report whole pixels, but Chromium's pointer events report fractional positions.
// The marquee keeps to whole pixels, so its border stays sharp.
const pixel = (event: PointerEvent): [number, number] => [
  Math.floor(event.clientX),
  Math.floor(event.clientY),
];

/** Selection geometry is local to the currently loaded page, never hidden pages. */
@Directive({
  selector: "[cedarExplorerSelection]",
  exportAs: "explorerSelection",
})
export class ExplorerSelection implements AfterViewInit, OnDestroy {
  @Input() selection: string[] = [];
  @Input() gridView = false;
  @Input() selectionDisabled = false;
  @Output() selectionChange = new EventEmitter<string[]>();
  @Output() openItem = new EventEmitter<string>();
  /** An item chosen alone with a click, a tap or Enter, which asks for its details. The arrow keys and Space only select. */
  @Output() chosen = new EventEmitter<string>();
  private host = inject<ElementRef<HTMLElement>>(ElementRef);
  private marquee = document.createElement("div");
  private drag?: MarqueeDrag;
  // The items the current or last marquee touched. Each press on empty space starts them afresh.
  private touched: HTMLElement[] = [];
  private anchor = "";
  private suppressClick = false;
  /**
   * Whether Ctrl or Cmd with an arrow key last moved focus without selecting. Space alone then adds
   * the focused item or takes it out, as Ctrl or Cmd with Space does, because macOS keeps Cmd+Space
   * for Spotlight and may keep Ctrl+Space for switching input sources.
   */
  private skipping = false;
  private base: string[] = [];
  private elements() {
    return [
      ...this.host.nativeElement.querySelectorAll<HTMLElement>(
        ".explorer-item",
      ),
    ];
  }
  private order() {
    return this.elements().map((e) => e.dataset["resourceId"]!);
  }
  ngAfterViewInit() {
    this.marquee.className = "explorer-marquee";
    this.host.nativeElement.append(this.marquee);
  }
  ngOnDestroy() {
    this.drag?.done.abort();
    this.marquee.remove();
  }
  @HostListener("pointerdown", ["$event"]) press(event: PointerEvent) {
    // The middle and right buttons draw no marquee.
    if (
      this.drag ||
      event.button === 1 ||
      event.button === 2 ||
      this.selectionDisabled ||
      (event.target as Element).closest(".explorer-item,button,a,input,thead") ||
      this.onScrollbar(event)
    )
      return;
    const additive = event.metaKey || event.ctrlKey || event.shiftKey;
    this.base = additive ? this.selection : [];
    // Without a modifier key, a press on empty space clears the selection, whether or not a drag
    // follows. A touch may begin a scroll instead, so it clears the selection only when it lifts
    // without having scrolled.
    const touch = event.pointerType === "touch";
    const [x, y] = pixel(event);
    const done = new AbortController();
    this.drag = {
      x,
      y,
      last: [x, y],
      items: this.elements().map((e) => [e, e.getBoundingClientRect()]),
      done,
      clearsOnRelease: !additive && touch,
    };
    const options = { signal: done.signal };
    window.addEventListener("pointermove", (e) => this.stretch(e), options);
    window.addEventListener("pointerup", () => this.release(true), options);
    for (const type of ["pointercancel", "contextmenu", "blur"])
      window.addEventListener(type, () => this.release(false), options);
    this.touched = [];
    if (!additive && !touch) {
      this.anchor = "";
      this.selectionChange.emit([]);
    }
  }
  /**
   * Whether a press fell on the list's own scrollbar. The browser targets the scrolling element
   * itself, and the press lies inside its border box but outside its client box. A vertical
   * scrollbar sits on the left in a right-to-left list, where `clientLeft` includes its width.
   */
  private onScrollbar(event: PointerEvent) {
    const list = this.host.nativeElement;
    if (event.target !== list) return false;
    const box = list.getBoundingClientRect();
    const x = event.clientX - box.left,
      y = event.clientY - box.top;
    if (x < 0 || y < 0 || x >= box.width || y >= box.height) return false;
    return (
      x < list.clientLeft ||
      y < list.clientTop ||
      x >= list.clientLeft + list.clientWidth ||
      y >= list.clientTop + list.clientHeight
    );
  }
  // A drag would otherwise select the text it crosses.
  @HostListener("selectstart", ["$event"]) keepText(event: Event) {
    if (this.drag) event.preventDefault();
  }
  private stretch(event: PointerEvent) {
    const drag = this.drag!;
    const [x, y] = pixel(event);
    if (x === drag.last[0] && y === drag.last[1]) return;
    drag.last = [x, y];
    const left = Math.min(x, drag.x),
      top = Math.min(y, drag.y),
      right = Math.max(x, drag.x),
      bottom = Math.max(y, drag.y);
    // The press and the pointer are opposite corners of the marquee.
    this.marquee.style.inset = `${top}px calc(100% - ${right}px) calc(100% - ${bottom}px) ${left}px`;
    this.marquee.style.display = "block";
    // An item is touched as soon as the marquee reaches it, even along an edge.
    this.touch(
      drag.items
        .filter(
          ([, r]) =>
            r.left <= right &&
            left <= r.right &&
            r.top <= bottom &&
            top <= r.bottom,
        )
        .map(([item]) => item),
    );
  }
  private touch(items: HTMLElement[]) {
    if (
      items.length === this.touched.length &&
      items.every((item, index) => item === this.touched[index])
    )
      return;
    this.touched = items;
    this.selectionChange.emit([
      ...new Set([...this.base, ...items.map((e) => e.dataset["resourceId"]!)]),
    ]);
  }
  private release(ended: boolean) {
    const drag = this.drag!;
    drag.done.abort();
    this.drag = undefined;
    this.marquee.style.display = "none";
    this.ignoreClick();
    if (ended && drag.clearsOnRelease && !this.touched.length) {
      this.anchor = "";
      this.selectionChange.emit([]);
    }
  }
  ignoreClick() {
    this.suppressClick = true;
    setTimeout(() => (this.suppressClick = false), 0);
  }
  choose(id: string, event: MouseEvent | KeyboardEvent, additive = event.metaKey || event.ctrlKey) {
    if (this.selectionDisabled || this.suppressClick) return;
    let next: string[];
    if (event.shiftKey) {
      const range = selectionRange(this.order(), this.anchor, id);
      next = additive ? [...new Set([...this.selection, ...range])] : range;
    } else {
      next = additive
        ? this.selection.includes(id)
          ? this.selection.filter((v) => v !== id)
          : [...this.selection, id]
        : [id];
      this.anchor = id;
    }
    this.selectionChange.emit(next);
  }
  @HostListener("click", ["$event"]) click(event: MouseEvent) {
    if (this.suppressClick || this.selectionDisabled) return;
    const target = event.target as Element;
    if (target.closest("button,a,input,thead")) return;
    this.skipping = false;
    const item = target.closest<HTMLElement>(".explorer-item");
    if (item) {
      this.choose(item.dataset["resourceId"]!, event);
      if (!event.shiftKey && !event.metaKey && !event.ctrlKey) this.chosen.emit(item.dataset["resourceId"]!);
    } else {
      this.anchor = "";
      this.selectionChange.emit([]);
    }
  }
  @HostListener("keydown", ["$event"]) key(event: KeyboardEvent) {
    if (
      this.selectionDisabled ||
      (event.target as Element).closest("button,a,input,select")
    )
      return;
    if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "a") {
      event.preventDefault();
      this.skipping = false;
      this.selectionChange.emit(this.order());
      return;
    }
    if (event.key === "Escape") {
      if (!document.querySelector(`[role="tooltip"],${rowPopups}`)) {
        this.skipping = false;
        this.anchor = "";
        this.selectionChange.emit([]);
      }
      return;
    }
    const item = (event.target as Element).closest<HTMLElement>(
      ".explorer-item",
    );
    if (!item) return;
    const id = item.dataset["resourceId"]!;
    if (event.key === "Enter") {
      event.preventDefault();
      this.skipping = false;
      if (this.gridView) this.openItem.emit(id);
      else {
        this.choose(id, event);
        if (!event.shiftKey && !event.metaKey && !event.ctrlKey) this.chosen.emit(id);
      }
      return;
    }
    // Space selects the item. With Ctrl or Cmd, or after Ctrl or Cmd with an arrow key moved focus
    // alone, it adds the item to the selection or takes it out.
    if (event.key === " ") {
      event.preventDefault();
      this.choose(id, event, this.skipping || event.metaKey || event.ctrlKey);
      return;
    }
    if (
      ![
        "ArrowLeft",
        "ArrowRight",
        "ArrowUp",
        "ArrowDown",
        "Home",
        "End",
      ].includes(event.key) ||
      // The list's rows sit one above another, so only the cards of the grid have neighbours.
      (!this.gridView && ["ArrowLeft", "ArrowRight"].includes(event.key))
    )
      return;
    event.preventDefault();
    const elements = this.elements();
    const order = elements.map((e) => e.dataset["resourceId"]!);
    let columns = 1;
    if (
      this.gridView &&
      elements.length > 1 &&
      (event.key === "ArrowUp" || event.key === "ArrowDown")
    ) {
      const firstTop = elements[0]!.getBoundingClientRect().top;
      while (
        columns < elements.length &&
        Math.abs(elements[columns]!.getBoundingClientRect().top - firstTop) < 2
      ) {
        columns++;
      }
    }
    const index = order.indexOf(id);
    const next =
      event.key === "Home"
        ? 0
        : event.key === "End"
          ? order.length - 1
          : Math.max(
              0,
              Math.min(
                order.length - 1,
                index +
                  ({
                    ArrowLeft: -1,
                    ArrowRight: 1,
                    ArrowUp: -columns,
                    ArrowDown: columns,
                  }[event.key] || 0),
              ),
            );
    // With Ctrl or Cmd held, the keys move focus alone, so that a selection can skip items.
    this.skipping = (event.metaKey || event.ctrlKey) && !event.shiftKey;
    const target = order[next];
    if (!this.skipping && target !== undefined) this.choose(target, event);
    elements[next]?.focus();
  }
}
