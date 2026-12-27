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
  host: { "(window:resize)": "resized()" },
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
    let best: { left: number; top: number } | undefined;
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
    if (!best) return;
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
