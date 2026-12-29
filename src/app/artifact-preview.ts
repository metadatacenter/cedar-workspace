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
import type {
  CedarEmbeddableValueConstraintDesignerElement,
  CevcdJsonObject,
} from "cedar-embeddable-value-constraint-designer";
import { Backend, HttpError, refusedRead } from "./backend.service";
import { CeeLoader } from "./cee-loader";
import { CevcdLoader } from "./cevcd-loader";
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

const DEFAULT_FIELD_CONTEXT: Record<string, unknown> = {
  xsd: "http://www.w3.org/2001/XMLSchema#",
  pav: "http://purl.org/pav/",
  bibo: "http://purl.org/ontology/bibo/",
  oslc: "http://open-services.net/ns/core#",
  schema: "http://schema.org/",
  skos: "http://www.w3.org/2004/02/skos/core#",
  "schema:name": { "@type": "xsd:string" },
  "schema:description": { "@type": "xsd:string" },
  "skos:prefLabel": { "@type": "xsd:string" },
  "skos:altLabel": { "@type": "xsd:string" },
  "pav:createdOn": { "@type": "xsd:dateTime" },
  "pav:createdBy": { "@type": "@id" },
  "pav:lastUpdatedOn": { "@type": "xsd:dateTime" },
  "oslc:modifiedBy": { "@type": "@id" },
};

const PROPERTIES_IRI: CeeJsonObject = {
  "@type": { type: "string", format: "uri" },
  "@id": { type: "string", format: "uri" },
  "rdfs:label": { type: ["string", "null"] },
  "skos:notation": { type: ["string", "null"] },
};

const PROPERTIES_LITERAL: CeeJsonObject = {
  "@type": { type: "string", format: "uri" },
  "rdfs:label": { type: ["string", "null"] },
  "@value": { type: ["string", "null"] },
  "@language": { type: ["string", "null"], minLength: 1 },
};

const PROPERTIES_BOOLEAN: CeeJsonObject = {
  "@type": { type: "string", format: "uri" },
  "@value": { type: ["boolean", "null"] },
};

function copyCodedSourceMeta(
  entry: Record<string, unknown>,
  target: Record<string, unknown>,
): void {
  if (typeof entry["sourceIri"] === "string" && entry["sourceIri"])
    target["iri"] = entry["sourceIri"];
  if (typeof entry["sourceSystem"] === "string" && entry["sourceSystem"])
    target["sourceSystem"] = entry["sourceSystem"];
  if (entry["version"] && typeof entry["version"] === "object")
    target["version"] = entry["version"];
  if (entry["links"] && typeof entry["links"] === "object")
    target["links"] = entry["links"];
}

function isComposedCodedRules(rules: Record<string, unknown>): boolean {
  const exclude = Array.isArray(rules["exclude"]) ? rules["exclude"] : [];
  if (exclude.length > 0) return true;
  const values = Array.isArray(rules["values"]) ? rules["values"] : [];
  return values.some(
    (entry) =>
      entry &&
      typeof entry === "object" &&
      !Array.isArray(entry) &&
      ((entry as Record<string, unknown>)["type"] === "intersection" ||
        (entry as Record<string, unknown>)["type"] === "reference"),
  );
}

/** Render a standalone Value Constraint as a transient TemplateField for `<cedar-embeddable-field>`. */
export function previewValueConstraint(artifact: CeeJsonObject): CeeJsonObject {
  const rules = artifact["_valueConstraints"];
  if (!rules || typeof rules !== "object" || Array.isArray(rules))
    throw new Error();
  const r = rules as Record<string, unknown>;
  const datatype = typeof r["datatype"] === "string" ? r["datatype"] : "";
  if (!datatype) throw new Error();

  const name = typeof artifact["schema:name"] === "string" ? artifact["schema:name"] : "";
  const description =
    typeof artifact["schema:description"] === "string" ? artifact["schema:description"] : "";
  const rawContext = artifact["@context"];
  const context: Record<string, unknown> = { ...DEFAULT_FIELD_CONTEXT };
  if (
    rawContext &&
    typeof rawContext === "object" &&
    !Array.isArray(rawContext) &&
    typeof (rawContext as Record<string, unknown>)["@language"] === "string"
  ) {
    context["@language"] = (rawContext as Record<string, unknown>)["@language"];
  }

  const base: Record<string, unknown> = {
    "@id": "urn:cedar:workspace:value-constraint-preview",
    "@type": "https://schema.metadatacenter.org/core/TemplateField",
    "@context": context,
    type: "object",
    title: name,
    description,
    "schema:name": name,
    "schema:description": description,
    "pav:createdOn": artifact["pav:createdOn"] ?? null,
    "pav:createdBy": artifact["pav:createdBy"] ?? null,
    "pav:lastUpdatedOn": artifact["pav:lastUpdatedOn"] ?? null,
    "oslc:modifiedBy": artifact["oslc:modifiedBy"] ?? null,
    additionalProperties: false,
    $schema: "http://json-schema.org/draft-04/schema#",
  };

  if (datatype === "iri") {
    const values = Array.isArray(r["values"]) ? r["values"] : [];
    const exclude = Array.isArray(r["exclude"]) ? r["exclude"] : [];
    if (isComposedCodedRules(r)) {
      const refId =
        typeof artifact["@id"] === "string" && artifact["@id"]
          ? artifact["@id"]
          : "urn:cedar:workspace:value-constraint-preview:ref";
      const refVersion =
        typeof artifact["pav:version"] === "string" && artifact["pav:version"]
          ? artifact["pav:version"]
          : "0.0.1";
      const vc: Record<string, unknown> = {
        requiredValue: false,
        ontologies: [],
        valueSets: [],
        classes: [],
        branches: [],
        values,
      };
      if (exclude.length > 0) vc["exclude"] = exclude;
      if (r["includeInactive"] === true) vc["includeInactive"] = true;
      return {
        ...base,
        "schema:schemaVersion": "1.7.0",
        _ui: { inputType: "textfield" },
        _valueConstraintRef: { id: refId, version: refVersion },
        _valueConstraints: vc,
        properties: PROPERTIES_IRI,
      } as CeeJsonObject;
    }
    const ontologies: Record<string, unknown>[] = [];
    const branches: Record<string, unknown>[] = [];
    const classes: Record<string, unknown>[] = [];
    for (const raw of values) {
      if (!raw || typeof raw !== "object" || Array.isArray(raw)) continue;
      const entry = raw as Record<string, unknown>;
      if (entry["type"] === "ontology") {
        const acronym = typeof entry["sourceAcronym"] === "string" ? entry["sourceAcronym"] : "";
        // A lookup reads the source system and acronym, so the service address is carried only where
        // the operand states one. None is derived from the acronym.
        const out: Record<string, unknown> = {
          ...(typeof entry["sourceUri"] === "string" && entry["sourceUri"] ? { uri: entry["sourceUri"] } : {}),
          acronym,
          name: entry["sourceName"] ?? acronym,
        };
        if (entry["termCount"] != null) out["numTerms"] = entry["termCount"];
        copyCodedSourceMeta(entry, out);
        if (Array.isArray(entry["exclusions"]) && entry["exclusions"].length > 0)
          out["exclusions"] = entry["exclusions"];
        ontologies.push(out);
      } else if (entry["type"] === "branch") {
        const out: Record<string, unknown> = {
          uri: entry["termBaseIri"],
          source: entry["sourceName"] ?? entry["sourceAcronym"],
          acronym: entry["sourceAcronym"],
          name: entry["termBaseLabel"],
          maxDepth: typeof entry["termMaxDepth"] === "number" ? entry["termMaxDepth"] : 0,
        };
        if (typeof entry["operator"] === "string" && entry["operator"])
          out["operator"] = entry["operator"];
        copyCodedSourceMeta(entry, out);
        branches.push(out);
      } else if (entry["type"] === "class") {
        const rawTermType = typeof entry["termType"] === "string" ? entry["termType"].toLowerCase() : "";
        const out: Record<string, unknown> = {
          uri: entry["termIri"],
          source: entry["sourceAcronym"],
          label: entry["termDisplayLabel"] ?? entry["termLabel"],
          prefLabel: entry["termLabel"],
          type: rawTermType === "value" ? "Value" : "OntologyClass",
        };
        copyCodedSourceMeta(entry, out);
        classes.push(out);
      }
    }
    const vc: Record<string, unknown> = {
      requiredValue: false,
      ontologies,
      valueSets: [],
      classes,
      branches,
    };
    if (r["includeInactive"] === true) vc["includeInactive"] = true;
    return {
      ...base,
      "schema:schemaVersion": "1.6.0",
      _ui: { inputType: "textfield" },
      _valueConstraints: vc,
      properties: PROPERTIES_IRI,
    } as CeeJsonObject;
  }

  if (datatype === "xsd:string") {
    const vc: Record<string, unknown> = { requiredValue: false };
    if (r["minLength"] != null) vc["minLength"] = r["minLength"];
    if (r["maxLength"] != null) vc["maxLength"] = r["maxLength"];
    if (r["regex"] != null) vc["regex"] = r["regex"];
    return {
      ...base,
      "schema:schemaVersion": "1.6.0",
      _ui: { inputType: "textfield" },
      _valueConstraints: vc,
      properties: PROPERTIES_LITERAL,
      required: ["@value"],
    } as CeeJsonObject;
  }

  if (datatype === "xsd:date" || datatype === "xsd:time" || datatype === "xsd:dateTime") {
    const granularity =
      typeof r["granularity"] === "string"
        ? r["granularity"]
        : datatype === "xsd:date"
          ? "day"
          : "second";
    const vc: Record<string, unknown> = {
      requiredValue: false,
      temporalType: datatype,
      temporalGranularity: granularity,
    };
    if (datatype !== "xsd:date" && typeof r["timezoneEnabled"] === "boolean")
      vc["timezoneEnabled"] = r["timezoneEnabled"];
    return {
      ...base,
      "schema:schemaVersion": "1.6.0",
      _ui: { inputType: "temporal" },
      _valueConstraints: vc,
      properties: PROPERTIES_LITERAL,
      required: ["@value", "@type"],
    } as CeeJsonObject;
  }

  if (datatype === "xsd:duration") {
    const vc: Record<string, unknown> = {
      requiredValue: false,
      durationType: "xsd:duration",
    };
    for (const key of ["coarsestGranularity", "finestGranularity", "minValue", "maxValue"]) {
      if (r[key] != null) vc[key] = r[key];
    }
    return {
      ...base,
      "schema:schemaVersion": "1.6.0",
      _ui: { inputType: "duration" },
      _valueConstraints: vc,
      properties: PROPERTIES_LITERAL,
      required: ["@value", "@type"],
    } as CeeJsonObject;
  }

  if (datatype === "xsd:boolean") {
    return {
      ...base,
      "schema:schemaVersion": "1.6.0",
      _ui: { inputType: "boolean" },
      _valueConstraints: {
        requiredValue: false,
        booleanType: "xsd:boolean",
      },
      properties: PROPERTIES_BOOLEAN,
      required: ["@value", "@type"],
    } as CeeJsonObject;
  }

  // Numeric (xsd:decimal, xsd:integer, xsd:int, xsd:long, xsd:float, xsd:double)
  const vc: Record<string, unknown> = {
    requiredValue: false,
    numberType: datatype,
  };
  if (r["minValue"] != null) vc["minValue"] = r["minValue"];
  if (r["maxValue"] != null) vc["maxValue"] = r["maxValue"];
  if (r["decimalPlaces"] != null) vc["decimalPlace"] = r["decimalPlaces"];
  if (r["unit"] != null) vc["unitOfMeasure"] = r["unit"];
  return {
    ...base,
    "schema:schemaVersion": "1.6.0",
    _ui: { inputType: "numeric" },
    _valueConstraints: vc,
    properties: PROPERTIES_LITERAL,
    required: ["@value", "@type"],
  } as CeeJsonObject;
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
      <header class="dialog-heading" role="none" [inert]="loading()">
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
        <div class="preview-title">
          <h2>{{ name }}</h2>
          @if (!loading() && (!error() || (trying() && hasSource))) {
            <button class="try-out" type="button" (click)="toggleTryOut()">
              {{ (trying() ? "Preview.Back" : "Preview.TryOut") | translate }}
            </button>
          }
        </div>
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
  private readonly cevcdLoader = inject(CevcdLoader);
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
  private resolvedArtifact?: CeeJsonObject;
  private alive = true;
  readonly state = new OperationCoordinator<"load" | "prepare" | "viewer">();
  private timer?: ReturnType<typeof setTimeout>;
  private originalFocus = document.activeElement as HTMLElement | null;
  get hasSource() {
    return !!this.source;
  }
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
      if (this.resource.resourceType === "folder") throw new Error();
      const isValueConstraint =
        this.resource.resourceType === "value-constraint";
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
        isValueConstraint ? this.cevcdLoader.load() : this.loader.load(),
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
  private async resolveValueConstraintReferences(
    artifact: CeeJsonObject,
    signal?: AbortSignal,
  ): Promise<void> {
    const vc = artifact["_valueConstraints"];
    if (!vc || typeof vc !== "object" || Array.isArray(vc)) return;
    const rules = vc as Record<string, unknown>;
    if (rules["datatype"] !== "iri") return;
    const cache = new Map<string, Record<string, unknown>>();
    const resolveList = async (
      entries: unknown,
      seen: Set<string>,
      depth: number,
    ): Promise<void> => {
      if (!Array.isArray(entries) || depth > 8) return;
      for (const raw of entries) {
        if (!raw || typeof raw !== "object" || Array.isArray(raw)) continue;
        const entry = raw as Record<string, unknown>;
        if (entry["type"] === "intersection") {
          await resolveList(entry["of"], seen, depth);
          continue;
        }
        if (entry["type"] !== "reference" || entry["resolved"]) continue;
        const id = typeof entry["id"] === "string" ? entry["id"] : "";
        const version = typeof entry["version"] === "string" ? entry["version"] : "";
        if (!id || !version) continue;
        const key = `${id}\0${version}`;
        if (seen.has(key)) continue;
        let snapshot = cache.get(key);
        if (!snapshot) {
          const reply = await this.api.request<CeeJsonObject>(
            `/value-constraints/${encodeURIComponent(resourcePathId(id))}?exact_version=${encodeURIComponent(version)}`,
            "GET",
            undefined,
            undefined,
            signal,
          );
          const refRules = reply.data?.["_valueConstraints"] as Record<string, unknown> | undefined;
          if (!refRules || !Array.isArray(refRules["values"])) continue;
          const nextSeen = new Set(seen);
          nextSeen.add(key);
          const refValues = JsonSourcePolicy.clone(refRules["values"]);
          const refExclude = Array.isArray(refRules["exclude"])
            ? JsonSourcePolicy.clone(refRules["exclude"])
            : [];
          await resolveList(refValues, nextSeen, depth + 1);
          await resolveList(refExclude, nextSeen, depth + 1);
          snapshot = {
            values: refValues,
            ...(refExclude.length > 0 ? { exclude: refExclude } : {}),
            // A snapshot states this either way, so that it never depends on what a reader assumes.
            includeInactive: refRules["includeInactive"] === true,
          };
          cache.set(key, snapshot);
        }
        entry["resolved"] = JsonSourcePolicy.clone(snapshot);
      }
    };
    await resolveList(rules["values"], new Set(), 0);
    await resolveList(rules["exclude"], new Set(), 0);
  }
  async toggleTryOut() {
    if (!this.alive || !this.source || this.loading()) return;
    if (this.error() && !this.trying()) return;
    const nextTrying = !this.trying();
    this.trying.set(nextTrying);
    this.error.set(null);
    this.loading.set(true);
    clearTimeout(this.timer);
    this.timer = setTimeout(() => this.fail(), 30000);
    const operation = this.state.begin("prepare", ["viewer"]);
    try {
      if (this.resource.resourceType === "value-constraint" && nextTrying) {
        const clone = this.resolvedArtifact
          ? null
          : JsonSourcePolicy.clone(this.source.artifact);
        await Promise.all([
          this.loader.load(),
          clone
            ? this.resolveValueConstraintReferences(clone, operation.signal)
            : Promise.resolve(),
        ]);
        if (!operation.current() || !this.alive || this.error()) return;
        if (clone) this.resolvedArtifact = clone;
      }
      operation.finish();
      this.mountViewer();
    } catch (e) {
      if (!operation.current()) return;
      operation.fail(e);
      this.fail();
    }
  }
  private mountViewer() {
    const operation = this.state.begin("viewer");
    // Each mode starts from an isolated copy, so trial edits never alter the fetched artifact. The
    // copies of the artifact keep its exact numbers, which a structured clone turns into plain
    // objects.
    const source = this.source!;
    const artifact = JsonSourcePolicy.clone(
      this.resource.resourceType === "value-constraint" && this.trying()
        ? (this.resolvedArtifact ?? source.artifact)
        : source.artifact,
    );
    const template = JsonSourcePolicy.clone(source.template);
    const config = structuredClone(source.config);
    if (this.resource.resourceType === "value-constraint" && !this.trying()) {
      const tag = "cedar-embeddable-value-constraint-designer";
      if (!customElements.get(tag)) throw new Error();
      const viewer = document.createElement(
        tag,
      ) as CedarEmbeddableValueConstraintDesignerElement;
      viewer.config = {
        previewMode: true,
        ...(config.terminologyBaseUrl
          ? { terminologyBaseUrl: config.terminologyBaseUrl }
          : {}),
        loadValueConstraint: async (id, version) => {
          try {
            const query = version
              ? `?exact_version=${encodeURIComponent(version)}`
              : "";
            const reply = await this.api.request<CeeJsonObject>(
              `/value-constraints/${encodeURIComponent(resourcePathId(id))}${query}`,
              "GET",
              undefined,
              undefined,
              operation.signal,
            );
            const data = reply.data;
            const vc = data?.["_valueConstraints"] as
              | Record<string, unknown>
              | undefined;
            return {
              id: typeof data?.["@id"] === "string" ? data["@id"] : id,
              version:
                typeof data?.["pav:version"] === "string"
                  ? data["pav:version"]
                  : (version ?? ""),
              name:
                typeof data?.["schema:name"] === "string"
                  ? data["schema:name"]
                  : undefined,
              description:
                typeof data?.["schema:description"] === "string"
                  ? data["schema:description"]
                  : null,
              status:
                typeof data?.["bibo:status"] === "string"
                  ? data["bibo:status"]
                  : null,
              datatype:
                typeof vc?.["datatype"] === "string" ? vc["datatype"] : undefined,
            };
          } catch (e) {
            if (e instanceof HttpError && e.status === 404) return null;
            throw e;
          }
        },
      };
      viewer.language = this.i18n.language;
      viewer.readOnly = true;
      this.mount.nativeElement.replaceChildren(viewer);
      viewer.loadArtifact(artifact as unknown as CevcdJsonObject);
      operation.finish();
      clearTimeout(this.timer);
      this.reveal();
      return;
    }
    const field =
      this.resource.resourceType === "field" ||
      this.resource.resourceType === "value-constraint";
    const fieldArtifact =
      this.resource.resourceType === "value-constraint"
        ? previewValueConstraint(artifact)
        : artifact;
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
      (viewer as CedarEmbeddableFieldElement).fieldObject = fieldArtifact;
    } else if (this.resource.resourceType === "instance") {
      (viewer as CedarEmbeddableEditorElement).templateAndInstanceObject = {
        templateObject: template,
        instanceObject: artifact,
      };
    } else (viewer as CedarEmbeddableEditorElement).templateObject = template;
  }

  close() {
    this.dispose();
    if (this.dialog.nativeElement.open) this.dialog.nativeElement.close();
    this.closed.emit();
    // Prefer the control that opened the dialog when still connected (for example, Info panel
    // links); fall back to the row button if a grid/list switch replaced the original trigger.
    if (this.originalFocus?.isConnected) this.originalFocus.focus();
    else
      document
        .querySelector<HTMLButtonElement>(
          `button[data-preview-id="${CSS.escape(this.resource["@id"])}"]`,
        )
        ?.focus();
  }
  private dispose() {
    this.alive = false;
    this.state.dispose();
    clearTimeout(this.timer);
    this.mount.nativeElement.replaceChildren();
  }
  ngOnDestroy() {
    const dialog = this.dialog?.nativeElement;
    this.dispose();
    if (dialog?.open) dialog.close();
  }
}
