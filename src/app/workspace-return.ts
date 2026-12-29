import { ChangeDetectionStrategy, Component, EventEmitter, Input, Output } from "@angular/core";
import { TranslatePipe } from "@ngx-translate/core";
import { Icon } from "./icon";
import { listingAddress } from "./listing-return";

/** The way back to the listing last left. Editors retain their guarded navigation behavior. */
@Component({
  selector: "cedar-workspace-return",
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [Icon, TranslatePipe],
  template: `
    @if (guarded) {
      <button type="button" [disabled]="disabled" (click)="activate.emit()"
        [attr.aria-label]="'Common.BackToWorkspace' | translate">
        <cedar-icon name="back" /><span>{{ 'Common.Workspace' | translate }}</span>
      </button>
    } @else {
      <a [href]="listing" [attr.aria-label]="'Common.BackToWorkspace' | translate">
        <cedar-icon name="back" /><span>{{ 'Common.Workspace' | translate }}</span>
      </a>
    }
  `,
  styleUrl: "./workspace-return.scss",
})
export class WorkspaceReturn {
  readonly listing = listingAddress();
  @Input() guarded = false;
  @Input() disabled = false;
  @Output() activate = new EventEmitter<void>();
}
