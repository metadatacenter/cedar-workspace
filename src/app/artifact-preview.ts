import { resourcePathId } from "./resource-address";
import { OperationCoordinator } from "./operation-coordinator";
import { Tooltip } from "./tooltip";
import { DialogKeyboard } from "./dialog-keyboard";
import {
  AfterViewInit,
  Component,
  ElementRef,
  EventEmitter,
  Input,
  OnDestroy,
  Output,
  ViewChild,
  afterNextRender,
  Injector,
  inject,
  signal,
} from "@angular/core";
import { TranslatePipe } from "@ngx-translate/core";
import type {
  CedarEmbeddableEditorElement,
  CedarEmbeddableFieldConfig,
  CedarEmbeddableFieldElement,
  CeeConfig,
  CeeJsonObject,
} from "cedar-embeddable-editor";
import { Backend, refusedRead } from "./backend.service";
import { CeeLoader } from "./cee-loader";
import { JsonSourcePolicy } from "./json-policy";
import { I18n, fallbackLanguage } from "./i18n";
import { FriendlyDatePipe } from "./friendly-date";
import { Icon } from "./icon";
import {
  Resource,
  collections,
  resourceIcon,
  statusLanguage,
  statusText,
  title,
  versioned,
} from "./resource";
import { StatusRegion } from "./status-region";

/** Render the element's contents as a transient template; the dialog owns its root heading. */
export function previewElement(element: CeeJsonObject): CeeJsonObject {
  return {
    ...element,
    "@id": "urn:cedar:workspace:element-preview",
    "@type": "https://schema.metadatacenter.org/core/Template",
  };
}

@Component({
  selector: "cedar-artifact-preview",
  imports: [
    Tooltip,
    DialogKeyboard,
    Icon,
    TranslatePipe,
    FriendlyDatePipe,
    StatusRegion,
  ],
  template: `
    <dialog
      #dialog
      cedarDialogKeyboard
      class="artifact-preview"
      [class.is-preparing]="loading()"
      [attr.aria-label]="name"
      (cancel)="$event.preventDefault(); $event.stopPropagation(); close()"
    >
      <!-- One status region says that the preview is loading, then that a trial saves nothing. -->
      <cedar-status
        [text]="
          (loading()
            ? 'Common.Loading'
            : trying() && !error()
              ? 'Preview.Unsaved'
              : ''
          ) | translate
        "
      />
      @if (loading()) {
        <div class="dialog-preparing-status">
          <span>{{ "Common.Loading" | translate }}</span>
          <button
            class="dialog-close"
            autofocus
            type="button"
            [attr.aria-label]="'Preview.Close' | translate"
            (click)="close()"
          >
            <cedar-icon name="close" />
          </button>
        </div>
      }
      <header class="dialog-heading" [inert]="loading()">
        <p class="preview-facts">
          <span
            class="preview-kind"
            aria-hidden="true"
            [cedarTooltip]="
              'ResourceTypes.' + resource.resourceType | translate
            "
            ><cedar-icon [name]="resourceIcon(resource.resourceType)"
          /></span>
          <!-- Each hidden space keeps two facts apart when the dot between them is not read. -->
          <span class="preview-release"
            ><span>{{
              "ResourceTypes." + resource.resourceType | translate
            }}</span>
            @if (versioned) {
              <span class="sr-only">&ngsp;</span
              ><span aria-hidden="true"> · </span
              ><span [cedarTooltip]="'Common.Version' | translate">{{
                resource["pav:version"] || ("Dashboard.Unversioned" | translate)
              }}</span>
              @if (status !== "—") {
                <span class="sr-only">&ngsp;</span
                ><span aria-hidden="true"> · </span
                ><span
                  [attr.lang]="statusLanguage"
                  [cedarTooltip]="'Dashboard.Status' | translate"
                  >{{ status }}</span
                >
              }
            }
            @if (resource["pav:lastUpdatedOn"]; as updated) {
              <span class="sr-only">&ngsp;</span
              ><span aria-hidden="true"> · </span
              ><time [attr.datetime]="updated" [cedarTooltip]="updated">{{
                updated | friendlyDate: now
              }}</time>
            }
          </span>
        </p>
        <h2>{{ name }}</h2>
        @if (!loading() && !error()) {
          <button class="try-out" type="button" (click)="toggleTryOut()">
            {{ (trying() ? "Preview.Back" : "Preview.TryOut") | translate }}
          </button>
        }
        <button
          class="dialog-close"
          type="button"
          [attr.aria-label]="'Preview.Close' | translate"
          [cedarTooltip]="'Preview.Close' | translate"
          (click)="close()"
        >
          <cedar-icon name="close" />
        </button>
      </header>
      <section
        [inert]="loading()"
        tabindex="0"
        [attr.aria-label]="'Preview.Label' | translate"
        [attr.aria-busy]="loading()"
      >
        @if (error(); as message) {
          <p role="alert">{{ message | translate }}</p>
        }
        @if (trying() && !error()) {
          <p class="try-out-notice">
            {{ "Preview.Unsaved" | translate }}
          </p>
        }
        <div #mount [hidden]="error() !== null"></div>
      </section>
    </dialog>
  `,
  styleUrl: "./artifact-preview.scss",
})
export class ArtifactPreview implements AfterViewInit, OnDestroy {
  @Input({ required: true }) resource!: Resource;
  @Output() closed = new EventEmitter<void>();
  @ViewChild("dialog", { static: true }) dialog!: ElementRef<HTMLDialogElement>;
  @ViewChild("mount", { static: true }) mount!: ElementRef<HTMLDivElement>;
  private readonly api = inject(Backend);
  private readonly loader = inject(CeeLoader);
  private readonly i18n = inject(I18n);
  private readonly injector = inject(Injector);
  readonly loading = signal(true);
  /** The translation key of what went wrong, or null while nothing has. */
  readonly error = signal<string | null>(null);
  readonly trying = signal(false);
  private source?: {
    artifact: CeeJsonObject;
    template: CeeJsonObject;
    config: CeeConfig;
  };
  private alive = true;
  readonly state = new OperationCoordinator<"load" | "viewer">();
  private timer?: ReturnType<typeof setTimeout>;
  private originalFocus = document.activeElement as HTMLElement | null;
  get name() {
    return title(this.resource, this.i18n.t("Common.Untitled"));
  }
  get versioned() {
    return versioned(this.resource);
  }
  get status() {
    return statusText(this.resource, this.i18n);
  }
  /** The servers' language, for a status Workspace does not know and so shows as the server states it. */
  get statusLanguage() {
    return statusLanguage(this.resource, this.i18n);
  }
  readonly resourceIcon = resourceIcon;
  /** When the preview opened; the heading gives its date relative to this, as the tile does. */
  readonly now = Date.now();
  private fail = (message = "Preview.Unavailable") => {
    if (!this.alive) return;
    clearTimeout(this.timer);
    this.error.set(message);
    this.mount.nativeElement.replaceChildren();
    this.reveal();
  };
  private reveal() {
    if (!this.loading()) return;
    this.loading.set(false);
    afterNextRender(
      () => {
        if (this.alive)
          this.dialog.nativeElement
            .querySelector<HTMLButtonElement>("header button.dialog-close")
            ?.focus();
      },
      { injector: this.injector },
    );
  }
  async ngAfterViewInit() {
    this.dialog.nativeElement.showModal();
    this.timer = setTimeout(this.fail, 30000);
    const loadOperation = this.state.begin("load");
    try {
      if (
        this.resource.resourceType === "folder" ||
        this.resource.resourceType === "value-constraint"
      )
        throw new Error();
      const [reply, config] = await Promise.all([
        this.api.request<CeeJsonObject>(
          "/" +
            collections[this.resource.resourceType] +
            "/" +
            encodeURIComponent(resourcePathId(this.resource["@id"])),
          "GET",
          undefined,
          undefined,
          loadOperation.signal,
        ),
        fetch("/config/embeddable-editor-config.json", {
          cache: "no-store",
          signal: loadOperation.signal,
        }).then(async (response) => {
          if (!response.ok) throw new Error();
          return (await response.json()) as CeeConfig;
        }),
        this.loader.load(),
      ]);
      if (!loadOperation.current() || !this.alive || this.error()) return;
      const artifact = reply.data;
      let template = artifact;
      if (this.resource.resourceType === "instance") {
        const id = artifact["schema:isBasedOn"];
        if (typeof id !== "string" || !id) throw new Error();
        try {
          template = (
            await this.api.request<CeeJsonObject>(
              "/templates/" + encodeURIComponent(resourcePathId(id)),
              "GET",
              undefined,
              undefined,
              loadOperation.signal,
            )
          ).data;
        } catch (e) {
          // The instance can be shared with someone its template is not, and trying again will not help.
          if (!loadOperation.current()) return;
          if (refusedRead(e)) {
            loadOperation.fail(e);
            return this.fail("Errors.TemplateUnreadable");
          }
          throw e;
        }
      } else if (this.resource.resourceType === "element")
        template = previewElement(artifact);
      if (!loadOperation.current() || !this.alive || this.error()) return;
      loadOperation.finish();
      this.source = { artifact, template, config };
      this.mountViewer();
    } catch (e) {
      if (!loadOperation.current()) return;
      loadOperation.fail(e);
      this.fail();
    }
  }
  toggleTryOut() {
    if (!this.alive || !this.source || this.loading() || this.error()) return;
    this.trying.update((value) => !value);
    this.loading.set(true);
    this.timer = setTimeout(this.fail, 30000);
    try {
      this.mountViewer();
    } catch {
      this.fail();
    }
  }
  private mountViewer() {
    const operation = this.state.begin("viewer");
    // Each mode starts from an isolated copy, so trial edits never alter the fetched artifact. The
    // copies of the artifact keep its exact numbers, which a structured clone turns into plain
    // objects.
    const source = this.source!;
    const artifact = JsonSourcePolicy.clone(source.artifact);
    const template = JsonSourcePolicy.clone(source.template);
    const config = structuredClone(source.config);
    const field = this.resource.resourceType === "field";
    const tag = field ? "cedar-embeddable-field" : "cedar-embeddable-editor";
    if (!customElements.get(tag)) throw new Error();
    const viewer = document.createElement(tag) as
      CedarEmbeddableEditorElement | CedarEmbeddableFieldElement;
    let shown = false;
    viewer.eventHandler = {
      ready: () => {
        if (!operation.current() || !this.alive || this.error()) return;
        shown = true;
        operation.finish();
        clearTimeout(this.timer);
        this.reveal();
      },
      // An error before the form is drawn means the artifact cannot be shown. One after it concerns
      // something inside the shown form, such as a terminology search, and leaves the form usable,
      // as the metadata editor leaves it too.
      error: (message) => {
        if (!operation.current() || shown) return;
        operation.fail(message);
        this.fail();
      },
    };
    // Configure a fresh editor before inputs. No persistence handlers are attached.
    const sharedConfig = {
      terminologyBaseUrl: config.terminologyBaseUrl,
      bridgeBaseUrl: config.bridgeBaseUrl,
      readOnlyMode: !this.trying(),
      previewMode: true,
      suppressEmptyFieldErrors: true,
      trustTemplateRichText: false,
      defaultLanguage: this.i18n.language,
      fallbackLanguage,
    };
    if (field) {
      const fieldConfig: CedarEmbeddableFieldConfig = {
        ...sharedConfig,
        // The preview's title gives a field's name, so the field states its type beneath it.
        showFieldType: true,
      };
      (viewer as CedarEmbeddableFieldElement).config = fieldConfig;
    } else {
      const editorConfig: CeeConfig = {
        ...config,
        ...sharedConfig,
        wrapFieldNames: !this.trying(),
        showDownloadMenu: false,
        showExpandCollapseAll: false,
        showTemplateDescription: true,
      };
      (viewer as CedarEmbeddableEditorElement).config = editorConfig;
    }
    this.mount.nativeElement.replaceChildren(viewer);
    if (field) {
      (viewer as CedarEmbeddableFieldElement).fieldObject = artifact;
    } else if (this.resource.resourceType === "instance") {
      (viewer as CedarEmbeddableEditorElement).templateAndInstanceObject = {
        templateObject: template,
        instanceObject: artifact,
      };
    } else (viewer as CedarEmbeddableEditorElement).templateObject = template;
  }

  close() {
    this.dispose();
    this.dialog.nativeElement.close();
    this.closed.emit();
    // A grid/list transition can replace the button that opened this dialog.
    const trigger = document.querySelector<HTMLButtonElement>(
      `button[data-preview-id="${CSS.escape(this.resource["@id"])}"]`,
    );
    if (trigger) trigger.focus();
    else if (this.originalFocus?.isConnected) this.originalFocus.focus();
  }
  private dispose() {
    this.alive = false;
    this.state.dispose();
    clearTimeout(this.timer);
    this.mount.nativeElement.replaceChildren();
  }
  ngOnDestroy() {
    this.dispose();
  }
}
