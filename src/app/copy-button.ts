import {
  afterRenderEffect,
  Component,
  computed,
  effect,
  DestroyRef,
  ElementRef,
  inject,
  input,
  output,
  signal,
  viewChild,
} from "@angular/core";
import { Icon } from "./icon";
import { TooltipController } from "./tooltip-controller";

@Component({
  selector: "cedar-copy-button",
  imports: [Icon],
  host: {
    "(pointerenter)": "enter($event)",
    "(pointerleave)": "leave()",
    "(window:resize)": "dismissed.set(true)",
  },
  template: `
    <button
      type="button"
      class="copy-icon"
      [attr.aria-label]="label()"
      [attr.aria-describedby]="visible() && !repeatsLabel() ? id : null"
      (focus)="focus($event)"
      (blur)="focused.set(false)"
      (click)="copied.emit()"
    >
      <cedar-icon name="copy" />
    </button>
    @if (visible()) {
      <span #tooltip role="tooltip" [id]="id">{{ help() || label() }}</span>
    }
  `,
  styleUrl: "./copy-button.scss",
})
export class CopyButton {
  private readonly controller = inject(TooltipController);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly tooltip = viewChild<ElementRef<HTMLElement>>("tooltip");
  private static nextId = 0;
  readonly id = `copy-help-${CopyButton.nextId++}`;
  readonly label = input.required<string>();
  readonly help = input("");
  readonly copied = output<void>();
  readonly hovered = signal(false);
  readonly focused = signal(false);
  readonly dismissed = signal(false);
  readonly visible = computed(
    () => !this.controller.suppressed() && !this.dismissed() && (this.hovered() || this.focused()),
  );
  /** Help that repeats the button's name adds nothing, so a screen reader is not given it twice. */
  readonly repeatsLabel = computed(() => !this.help() || this.help() === this.label());
  private timer?: ReturnType<typeof setTimeout>;
  constructor() {
    effect(() => {
      if (this.controller.suppressed()) {
        this.hovered.set(false);
        this.focused.set(false);
        this.dismissed.set(true);
      }
    });
    // Fixed positioning escapes the Instances list's scrolling/clipping box.
    afterRenderEffect(() => {
      const tip = this.tooltip()?.nativeElement;
      if (!tip) return;
      const anchor = this.host.nativeElement.getBoundingClientRect();
      const bounds = tip.getBoundingClientRect();
      const gutter = parseFloat(
        getComputedStyle(tip).getPropertyValue("--cedar-space-2"),
      );
      tip.style.left = `${Math.max(gutter, Math.min(anchor.right - bounds.width, innerWidth - bounds.width - gutter))}px`;
      const above = anchor.top - bounds.height;
      tip.style.top = `${above >= gutter ? above : anchor.bottom}px`;
      tip.style.visibility = "visible";
    });
    const dismiss = () => this.dismissed.set(true);
    // Escape closes the help and nothing else, such as the dialog the button is in.
    const escape = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || !this.visible()) return;
      event.preventDefault();
      event.stopPropagation();
      this.dismissed.set(true);
    };
    document.addEventListener("scroll", dismiss, true);
    document.addEventListener("keydown", escape, true);
    inject(DestroyRef).onDestroy(() => {
      clearTimeout(this.timer);
      document.removeEventListener("scroll", dismiss, true);
      document.removeEventListener("keydown", escape, true);
    });
  }
  /** The help opens after the same short wait as every other help, so a passing pointer opens none. */
  enter(event: PointerEvent) {
    if (event.pointerType === "touch" || this.controller.suppressed()) return;
    clearTimeout(this.timer);
    // The pointer came back from the help, or onto it, before the help closed.
    if (this.hovered() && !this.dismissed()) return;
    this.timer = setTimeout(() => {
      this.dismissed.set(false);
      this.hovered.set(true);
    }, 250);
  }
  /** The help stays a moment after the pointer leaves, so that the pointer can cross onto it. */
  leave() {
    clearTimeout(this.timer);
    this.timer = setTimeout(() => this.hovered.set(false), 100);
  }
  focus(event: FocusEvent) {
    // WebKit counts focus a script moves as focus-visible, so help opens on focus only after a key.
    if (this.controller.suppressed() || !this.controller.keyboardLast()) return;
    this.dismissed.set(false);
    this.focused.set((event.target as HTMLElement).matches(":focus-visible"));
  }
}
