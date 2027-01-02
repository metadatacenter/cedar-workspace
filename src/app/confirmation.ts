import {
  Component,
  ElementRef,
  Injectable,
  effect,
  inject,
  signal,
  viewChild,
} from "@angular/core";
import { NavigationStart, Router } from "@angular/router";
import { TranslatePipe } from "@ngx-translate/core";
import { Icon } from "./icon";
import { DialogKeyboard } from "./dialog-keyboard";

@Injectable({ providedIn: "root" })
export class Confirmation {
  readonly message = signal("");
  readonly icon = signal("warning");
  readonly headingIcon = signal("");
  private resolve?: (accepted: boolean) => void;
  private returnFocus: HTMLElement | null = null;
  constructor() {
    // Navigating ends a pending decision, which would otherwise stay over the next page and refuse
    // every later one. A page's leave check asks after its navigation has started, so the navigation
    // that asks it does not end it.
    inject(Router).events.subscribe((event) => {
      if (event instanceof NavigationStart && this.resolve) this.finish(false);
    });
  }
  confirm(
    message: string,
    icon = "warning",
    headingIcon = "",
  ): Promise<boolean> {
    // A second activation must not replace a decision already in progress.
    if (this.resolve) return Promise.resolve(false);
    this.returnFocus = document.activeElement as HTMLElement | null;
    this.icon.set(icon);
    this.headingIcon.set(headingIcon);
    this.message.set(message);
    return new Promise((resolve) => {
      this.resolve = resolve;
    });
  }
  finish(accepted: boolean) {
    const resolve = this.resolve;
    this.resolve = undefined;
    this.message.set("");
    const target = this.returnFocus;
    queueMicrotask(() => {
      if (target?.isConnected) target.focus();
    });
    resolve?.(accepted);
  }
}

@Component({
  selector: "cedar-confirmation",
  imports: [DialogKeyboard, TranslatePipe, Icon],
  template: `@if (confirmation.message()) {
    <dialog
      #dialog
      cedarDialogKeyboard
      class="confirmation-dialog dialog-stack"
      aria-labelledby="confirmation-title"
      aria-describedby="confirmation-message"
      (cancel)="
        $event.preventDefault(); $event.stopPropagation(); decide(false)
      "
    >
      <h2 id="confirmation-title" class="resource-dialog-title">
        @if (confirmation.headingIcon()) {
          <cedar-icon [name]="confirmation.headingIcon()" />
        }
        {{ "Confirmation.Title" | translate }}
      </h2>
      <p id="confirmation-message">
        <cedar-icon [name]="confirmation.icon()" /><span>{{
          confirmation.message()
        }}</span>
      </p>
      <footer role="none">
        <button autofocus (click)="decide(false)">
          {{ "Common.Cancel" | translate }}</button
        ><button class="primary" (click)="decide(true)">
          {{ "Common.Yes" | translate }}
        </button>
      </footer>
    </dialog>
  }`,
  styles: [
    `
      @use "@org.metadatacenter/cedar-design-tokens/patterns";
      dialog {
        @include patterns.viewport-fit(460px);
      }
      p {
        display: flex;
        align-items: center;
        gap: var(--cedar-space-2);
        line-height: var(--cedar-control-line-height-default);
      }
      cedar-icon {
        flex-shrink: 0;
        color: var(--cedar-color-primary);
      }
    `,
  ],
})
export class ConfirmationOutlet {
  readonly confirmation = inject(Confirmation);
  readonly dialog = viewChild<ElementRef<HTMLDialogElement>>("dialog");
  constructor() {
    // A question asked before the page has drawn the end of the last one takes over its dialog,
    // which that answer closed. The message is read here so that the dialog opens again.
    effect(() => {
      const dialog = this.dialog()?.nativeElement;
      if (this.confirmation.message() && dialog && !dialog.open) dialog.showModal();
    });
  }
  decide(accepted: boolean) {
    this.dialog()?.nativeElement.close();
    this.confirmation.finish(accepted);
  }
}
