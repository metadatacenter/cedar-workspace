import { controlBoxes, covered } from "./covered-control";
import { Tooltip } from "./tooltip";
import {
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  Injector,
  afterNextRender,
  effect,
  inject,
  input,
  signal,
  viewChild,
} from "@angular/core";
import { TranslatePipe } from "@ngx-translate/core";
import { Icon } from "./icon";
import { StatusRegion } from "./status-region";

@Component({
  selector: "cedar-toast",
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [Tooltip, Icon, TranslatePipe, StatusRegion],
  template: `@if (message() && visible()) {
    <div
      #toast
      class="toast"
      [class.warns]="warns()"
      (mouseenter)="pause()"
      (mouseleave)="resume()"
      (focusin)="pause()"
      (focusout)="resume()"
    >
      <cedar-icon [name]="warns() ? 'warning' : 'check'" /><span>{{ message() }}</span>
      <button
        (focus)="origin = $event.relatedTarget"
        [attr.aria-label]="'Toast.Dismiss' | translate"
        [cedarTooltip]="'Toast.Dismiss' | translate"
        (click)="dismiss()"
      >
        <cedar-icon name="close" />
      </button>
    </div>
  }
  @if (live()) {
    <cedar-status [text]="visible() && !saidElsewhere() ? message() : ''" />
  }`,
  styleUrl: "./toast.scss",
  host: { "(window:resize)": "resized()", "(window:scroll)": "resized()" },
})
export class Toast {
  readonly message = input("");
  /** Whether the message is of something unfinished, which a tick would call done. */
  readonly warns = input(false);
  /**
   * Whether the toast keeps a status region, which says each message while the toast shows it. A
   * page keeps the toast in place while it has no message, so that the region is there before the
   * first. A page that says every outcome in a status region of its own turns this off, so that
   * each is said once.
   */
  readonly live = input(true);
  /** Whether a status region elsewhere says the current message, so that the toast only shows it. */
  readonly saidElsewhere = input(false);
  /**
   * The end of the window the toast shows at while it covers no control there, for a page or dialog
   * whose controls reach the end of the window. It otherwise shows at the other end, or, in a window
   * too small for either, where it covers the least of them. Without a value, it stays at the bottom
   * whatever it covers.
   */
  readonly clearsControls = input<"top" | "bottom">();
  readonly visible = signal(false);
  private readonly toast = viewChild<ElementRef<HTMLElement>>("toast");
  private timer?: ReturnType<typeof setTimeout>;
  constructor() {
    effect((onCleanup) => {
      this.visible.set(!!this.message());
      this.resume();
      onCleanup(() => this.pause());
    });
    const injector = inject(Injector);
    effect((onCleanup) => {
      const toast = this.toast()?.nativeElement;
      this.message();
      if (!toast || !this.clearsControls()) return;
      afterNextRender(() => this.place(toast), { injector });
      // A dialog that grows or shrinks under the toast moves its controls.
      const dialog = toast.closest("dialog");
      if (!dialog || typeof ResizeObserver === "undefined") return;
      const resizes = new ResizeObserver(() => this.place(toast));
      resizes.observe(dialog);
      onCleanup(() => resizes.disconnect());
    });
  }
  private place(toast: HTMLElement) {
    toast.removeAttribute("style");
    // The page behind a dialog cannot be used, so only the dialog's own controls count.
    const controls = controlBoxes(toast.closest("dialog") ?? document, (control) => toast.contains(control));
    const at = (atTop: boolean) => {
      toast.classList.toggle("at-top", atTop);
      return toast.getBoundingClientRect();
    };
    const atTop = this.clearsControls() === "top";
    const other = at(!atTop);
    const first = at(atTop);
    if (!covered(first, controls)) return;
    if (!covered(other, controls)) {
      toast.classList.toggle("at-top", !atTop);
      return;
    }
    let least = covered(first, controls);
    let best: { left: number; top: number; maxWidth?: number } | undefined;
    // From the one end to the other, first along the end of the line and then along its start.
    const distance = Math.abs(other.top - first.top);
    for (const left of [first.left, innerWidth - first.right])
      for (let moved = 0; moved <= distance && least > 0; moved += 4) {
        const y = atTop ? first.top + moved : first.top - moved;
        const area = covered(
          { left, right: left + first.width, top: y, bottom: y + first.height },
          controls,
        );
        if (area < least) {
          least = area;
          best = { left, top: y };
        }
      }
    if (least > 0) {
      const scan = (w: number, h: number, maxWidth?: number) => {
        if (w > innerWidth - 8 || h > innerHeight - 8) return;
        const maxTop = Math.max(4, innerHeight - h - 4);
        const maxLeft = Math.max(4, innerWidth - w - 4);
        const xs = [
          ...new Set(
            [first.left, innerWidth - first.right, 4, maxLeft].map((x) =>
              Math.max(4, Math.min(maxLeft, x)),
            ),
          ),
        ];
        for (const left of xs) {
          for (let y = 4; y <= maxTop && least > 0; y += 4) {
            const area = covered(
              { left, right: left + w, top: y, bottom: y + h },
              controls,
            );
            if (area < least) {
              least = area;
              best = { left, top: y, maxWidth };
            }
          }
          if (least > 0) {
            const area = covered(
              { left, right: left + w, top: maxTop, bottom: maxTop + h },
              controls,
            );
            if (area < least) {
              least = area;
              best = { left, top: maxTop, maxWidth };
            }
          }
        }
      };
      // In a short or zoomed window, scan the whole viewport first at the natural width.
      scan(first.width, first.height);
      // If controls still leave no free spot (such as narrow 400% zoom), wrap narrower so the
      // notice fits beside right-aligned controls without covering any of them.
      if (least > 0) {
        for (const candidate of [220, 196, 176, 156, 136, 120]) {
          if (candidate >= first.width - 8 || candidate > innerWidth - 8) continue;
          toast.style.maxWidth = `${candidate}px`;
          const box = toast.getBoundingClientRect();
          scan(box.width, box.height, candidate);
          if (least === 0) break;
        }
        toast.style.maxWidth = "";
      }
    }
    if (!best) return;
    if (best.maxWidth !== undefined) toast.style.maxWidth = `${best.maxWidth}px`;
    toast.style.left = `${best.left}px`;
    toast.style.right = "auto";
    toast.style.top = `${best.top}px`;
    // With the edge it has at the end of the window as well, it would stretch from one to the other.
    toast.style.bottom = "auto";
  }
  /** A window of another size has its controls elsewhere. */
  resized() {
    const toast = this.toast()?.nativeElement;
    if (toast && this.clearsControls()) this.place(toast);
  }
  pause() {
    clearTimeout(this.timer);
  }
  resume() {
    this.pause();
    this.timer = setTimeout(() => this.visible.set(false), 6000);
  }
  /** The control focus came from to the dismiss button, which gets it back on dismissal. */
  origin: EventTarget | null = null;
  dismiss() {
    this.pause();
    this.visible.set(false);
    if (this.origin instanceof HTMLElement && this.origin.isConnected)
      this.origin.focus();
    this.origin = null;
  }
}
