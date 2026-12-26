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

const controls = "a[href], button, input, select, textarea, [role=treeitem], [tabindex='0']";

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
   * the window. It then shows at the top, or at the bottom when only there it would cover none.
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
    const covers = (atTop: boolean) => {
      toast.classList.toggle("at-top", atTop);
      const own = toast.getBoundingClientRect();
      return [...document.querySelectorAll<HTMLElement>(controls)].some((control) => {
        if (toast.contains(control)) return false;
        const { left, right, top, bottom, width } = control.getBoundingClientRect();
        const over = width > 0 && left < own.right && right > own.left && top < own.bottom && bottom > own.top;
        // A closed menu keeps the boxes of the controls inside it.
        return over && control.checkVisibility();
      });
    };
    if (covers(true) && covers(false)) toast.classList.add("at-top");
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
