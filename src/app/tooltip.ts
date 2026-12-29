import {
  Directive,
  ElementRef,
  Input,
  OnDestroy,
  inject,
} from "@angular/core";
import { TooltipController } from "./tooltip-controller";

/** Shared, local help: no browser-dependent native-title delay or network request. */
@Directive({
  selector: "[cedarTooltip]",
  host: {
    "[attr.data-cedar-help]": "text || null",
    "[attr.data-cedar-help-clears]": "clearsControls ? '' : null",
  },
})
export class Tooltip implements OnDestroy {
  private readonly controller = inject(TooltipController);
  private readonly host =
    inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;
  private _text: string | null | undefined = "";

  /**
   * Whether the help keeps off the page's other controls, for a control in a list whose next row has
   * one just below. It then shows above or beside the control when only there it would cover none.
   */
  @Input("cedarTooltipClearsControls") clearsControls = false;

  @Input("cedarTooltip")
  get text(): string | null | undefined {
    return this._text;
  }
  set text(value: string | null | undefined) {
    if (value === this._text) return;
    this._text = value;
    if (this.controller.owns(this.host)) this.controller.hide(this.host);
  }

  ngOnDestroy() {
    if (this.controller.owns(this.host)) this.controller.hide(this.host);
  }
}
