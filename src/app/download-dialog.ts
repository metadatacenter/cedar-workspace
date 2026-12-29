import {
  AfterViewInit,
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  Injector,
  OnDestroy,
  computed,
  inject,
  input,
  output,
  signal,
  viewChild,
} from "@angular/core";
import { TranslatePipe } from "@ngx-translate/core";
import { Backend, HttpError, failureText } from "./backend.service";
import { DialogKeyboard } from "./dialog-keyboard";
import { focusTakenFrom } from "./focus-return";
import { I18n } from "./i18n";
import { Icon } from "./icon";
import { JsonSourcePolicy } from "./json-policy";
import { Resource, resourceIcon, title } from "./resource";
import { ServerLanguage } from "./server-text";
import { StatusRegion } from "./status-region";
import { Tooltip } from "./tooltip";

/** One representation of a stored artifact the resource server writes. */
export interface DownloadFormat {
  id: "yaml" | "yaml-compact" | "json" | "nquads";
  /** The translation key of the format's name. */
  key: string;
  /** What the request adds to the artifact's address. */
  query: string;
  extension: "yaml" | "json" | "nq";
  mediaType: string;
}

const yaml: DownloadFormat = {
  id: "yaml",
  key: "Download.Yaml",
  query: "format=yaml",
  extension: "yaml",
  mediaType: "application/yaml",
};
const compactYaml: DownloadFormat = {
  ...yaml,
  id: "yaml-compact",
  key: "Download.CompactYaml",
  query: "format=yaml&compact=true",
};
/** The stored document. The server's `json` format would leave its JSON-LD out. */
const stored = (key: string): DownloadFormat => ({
  id: "json",
  key,
  query: "format=jsonld",
  extension: "json",
  mediaType: "application/json",
});
const nquads: DownloadFormat = {
  id: "nquads",
  key: "Download.NQuads",
  query: "format=rdf-nquad",
  extension: "nq",
  mediaType: "application/n-quads",
};

/** The formats an artifact can be saved in, in the order the form's own download menu lists them. */
export function downloadFormats(r: Resource): DownloadFormat[] {
  switch (r.resourceType) {
    case "folder":
      return [];
    case "instance":
      return [yaml, compactYaml, stored("Download.JsonLd"), nquads];
    case "value-constraint":
      return [yaml, compactYaml, stored("Download.Json")];
    default:
      return [yaml, compactYaml, stored("Download.JsonSchema")];
  }
}

/**
 * The name of the saved file: the artifact's own name, its type and, for the compact form, which
 * form it is. Anything a file name should not carry becomes a dash.
 */
export function downloadFilename(r: Resource, format: DownloadFormat): string {
  const stem =
    title(r, "")
      .trim()
      .replace(/[^\p{L}\p{N}_-]+/gu, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 80) || "cedar";
  const compact = format.id === "yaml-compact" ? "-compact" : "";
  return `${stem}-${r.resourceType}${compact}.${format.extension}`;
}

/** Saves a stored artifact as a file, in the format the person chooses. */
@Component({
  selector: "cedar-download-dialog",
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [DialogKeyboard, Icon, ServerLanguage, StatusRegion, Tooltip, TranslatePipe],
  template: `
    <dialog
      class="dialog-stack"
      #dialog
      cedarDialogKeyboard
      aria-labelledby="download-title"
      (cancel)="$event.preventDefault(); close()"
    >
      <header class="dialog-heading" role="none">
        <h2 id="download-title" class="resource-dialog-title">
          <cedar-icon name="download" />{{ "Download.Title" | translate }}
        </h2>
        <button
          class="dialog-close"
          type="button"
          (click)="close()"
          [attr.aria-label]="'ResourceDialog.Close' | translate"
          [cedarTooltip]="'ResourceDialog.Close' | translate"
        >
          <cedar-icon name="close" />
        </button>
      </header>
      <cedar-status [text]="busy() ? ('Download.Preparing' | translate) : ''" />
      <p class="resource-dialog-resource">
        <cedar-icon [name]="resourceIcon(resource().resourceType)" /><span>{{ name() }}</span>
      </p>
      @if (error()) {
        <p class="alert" role="alert" [attr.lang]="error() | serverLanguage">{{ error() }}</p>
      }
      @if (busy()) {
        <p class="download-preparing">{{ "Download.Preparing" | translate }}</p>
      }
      <div class="download-formats" role="group" [attr.aria-label]="'Download.Format' | translate">
        @for (format of formats(); track format.id) {
          <button type="button" [disabled]="busy()" (click)="download(format)">
            {{ format.key | translate }}
          </button>
        }
      </div>
    </dialog>
  `,
  styles: `
    .download-formats {
      display: flex;
      flex-wrap: wrap;
      gap: var(--cedar-space-2);
    }
    .download-preparing {
      margin: 0;
      color: var(--cedar-text-muted);
    }
  `,
})
export class DownloadDialog implements AfterViewInit, OnDestroy {
  private readonly api = inject(Backend);
  private readonly i18n = inject(I18n);
  private readonly injector = inject(Injector);
  readonly resource = input.required<Resource>();
  readonly closed = output<void>();
  private readonly dialog = viewChild.required<ElementRef<HTMLDialogElement>>("dialog");
  /** The control that opened the dialog, which takes focus back when it closes. */
  private readonly opener =
    document.activeElement instanceof HTMLElement ? document.activeElement : null;
  private readonly controller = new AbortController();
  protected readonly resourceIcon = resourceIcon;
  protected readonly name = computed(() => title(this.resource(), this.i18n.t("Common.Untitled")));
  readonly formats = computed(() => downloadFormats(this.resource()));
  readonly busy = signal(false);
  readonly error = signal("");

  ngAfterViewInit() {
    const dialog = this.dialog().nativeElement;
    dialog.showModal();
    dialog.querySelector<HTMLButtonElement>(".download-formats button")?.focus();
  }
  ngOnDestroy() {
    this.controller.abort();
    const dialog = this.dialog().nativeElement;
    if (dialog.open) dialog.close?.();
    if (this.opener?.isConnected) this.opener.focus();
  }
  close() {
    this.closed.emit();
  }
  async download(format: DownloadFormat) {
    if (this.busy()) return;
    const resource = this.resource();
    const refocus = focusTakenFrom(this.dialog().nativeElement, this.injector);
    this.busy.set(true);
    this.error.set("");
    try {
      const response = await this.api.raw(
        `${this.api.path(resource)}?${format.query}`,
        "GET",
        undefined,
        undefined,
        format.mediaType,
        this.controller.signal,
      );
      const text = await response.text().catch(() => {
        // The connection dropped after the status arrived and before the document did.
        throw new HttpError(0, this.i18n.t("Errors.Unreachable"));
      });
      if (this.controller.signal.aborted) return;
      save(downloadFilename(resource, format), format.mediaType, this.readable(text, format));
      this.close();
    } catch (e) {
      if (!this.controller.signal.aborted) this.error.set(failureText(e, this.i18n));
    } finally {
      this.busy.set(false);
      if (!this.controller.signal.aborted && this.dialog().nativeElement.open) refocus();
    }
  }
  /** The server answers with the document on one line. A person reads the file, so it is indented. */
  private readable(text: string, format: DownloadFormat): string {
    if (format.id !== "json") return text;
    try {
      return JsonSourcePolicy.stringify(JsonSourcePolicy.parse(text), 2);
    } catch {
      throw new HttpError(200, this.i18n.t("Errors.UnreadableResponse"));
    }
  }
}

function save(filename: string, mediaType: string, content: string) {
  const url = URL.createObjectURL(new Blob([content], { type: mediaType }));
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename;
  anchor.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
