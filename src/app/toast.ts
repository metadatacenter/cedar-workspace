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
      (mouseenter)="pause()"
      (mouseleave)="resume()"
      (focusin)="pause()"
      (focusout)="resume()"
    >
      <cedar-icon name="check" /><span>{{ message() }}</span>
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
   * Whether the toast keeps off the page's controls, for a page that has them down to the bottom of
   * the window. It then shows at the top, or at the bottom when only there it would cover none. In a
   * window too small for either, it shows where it covers the least of them.
   */
  readonly clearsControls = input(false);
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
    effect(() => {
      const toast = this.toast()?.nativeElement;
      this.message();
      if (toast && this.clearsControls()) afterNextRender(() => this.place(toast), { injector });
    });
  }
  private place(toast: HTMLElement) {
    toast.removeAttribute("style");
    const controls = controlBoxes((control) => toast.contains(control));
    const at = (atTop: boolean) => {
      toast.classList.toggle("at-top", atTop);
      return toast.getBoundingClientRect();
    };
    const bottom = at(false);
    const top = at(true);
    if (!covered(top, controls)) return;
    if (!covered(bottom, controls)) {
      toast.classList.remove("at-top");
      return;
    }
    let least = covered(top, controls);
    let best: { left: number; top: number } | undefined;
    // From the top down, first along the end of the window and then along its start.
    for (const left of [top.left, innerWidth - top.right])
      for (let y = top.top; y <= bottom.top && least > 0; y += 4) {
        const area = covered(
          { left, right: left + top.width, top: y, bottom: y + top.height },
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
