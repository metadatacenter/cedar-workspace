import {
  ChangeDetectionStrategy,
  Component,
  Input,
  inject,
} from "@angular/core";
import { DomSanitizer, SafeHtml } from "@angular/platform-browser";
import {
  getIcon,
  iconStyle,
} from "@org.metadatacenter/cedar-design-tokens/icons";

@Component({
  selector: "cedar-icon",
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `<svg
    [attr.viewBox]="style.viewBox"
    [attr.width]="style[size]"
    [attr.height]="style[size]"
    fill="none"
    stroke="currentColor"
    [attr.stroke-width]="style.strokeWidth"
    stroke-linecap="round"
    stroke-linejoin="round"
    aria-hidden="true"
    focusable="false"
    [attr.data-cedar-icon]="definition.name"
    [innerHTML]="body"
  ></svg>`,
  styles: [
    ":host { display: inline-flex; align-items: center; justify-content: center; vertical-align: middle; } svg { display: block; }",
  ],
})
export class Icon {
  @Input() name = "artifact-field";
  @Input() size: "small" | "default" | "large" = "default";

  readonly style = iconStyle;
  private readonly sanitizer = inject(DomSanitizer);
  get definition() {
    return getIcon(this.name);
  }
  private rendered?: { body: string; html: SafeHtml };
  get body(): SafeHtml {
    // Only geometry from the shared, build-validated registry is trusted. The trusted value is
    // made once for each geometry. Angular writes the markup again whenever the bound value is
    // another object, so a new one on every check would redraw the icon though nothing changed.
    const body = this.definition.body;
    if (this.rendered?.body !== body)
      // eslint-disable-next-line no-restricted-syntax -- Geometry comes strictly from the build-validated Lucide icon registry.
      this.rendered = { body, html: this.sanitizer.bypassSecurityTrustHtml(body) };
    return this.rendered.html;
  }
}
