import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  input,
} from "@angular/core";
import { DomSanitizer, SafeHtml } from "@angular/platform-browser";
import {
  getIcon,
  iconStyle,
} from "@org.metadatacenter/cedar-design-tokens/icons";

interface CachedIcon {
  name: string;
  html: SafeHtml;
}

const iconCache = new WeakMap<DomSanitizer, Map<string, CachedIcon>>();

function resolveIcon(sanitizer: DomSanitizer, name: string): CachedIcon {
  let byName = iconCache.get(sanitizer);
  if (!byName) {
    byName = new Map();
    iconCache.set(sanitizer, byName);
  }
  let cached = byName.get(name);
  if (!cached) {
    const definition = getIcon(name);
    cached = {
      name: definition.name,
      // eslint-disable-next-line no-restricted-syntax -- Geometry comes strictly from the build-validated Lucide icon registry.
      html: sanitizer.bypassSecurityTrustHtml(definition.body),
    };
    byName.set(name, cached);
  }
  return cached;
}

@Component({
  selector: "cedar-icon",
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `<svg
    [attr.viewBox]="style.viewBox"
    [attr.width]="style[size()]"
    [attr.height]="style[size()]"
    fill="none"
    stroke="currentColor"
    [attr.stroke-width]="style.strokeWidth"
    stroke-linecap="round"
    stroke-linejoin="round"
    aria-hidden="true"
    focusable="false"
    [attr.data-cedar-icon]="resolved().name"
    [innerHTML]="resolved().html"
  ></svg>`,
  styles: [
    ":host { display: inline-flex; align-items: center; justify-content: center; vertical-align: middle; } svg { display: block; }",
  ],
})
export class Icon {
  readonly name = input("artifact-field");
  readonly size = input<"small" | "default" | "large">("default");

  readonly style = iconStyle;
  private readonly sanitizer = inject(DomSanitizer);
  // Cached per DomSanitizer + icon name so repeated rows share one trusted SafeHtml instance.
  readonly resolved = computed(() => resolveIcon(this.sanitizer, this.name()));
}
