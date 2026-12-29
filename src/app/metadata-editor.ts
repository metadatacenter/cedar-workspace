import { JsonSourcePolicy, canonicalJson } from "./json-policy";
import {
  mintResourceId,
  resourceSelector,
  resourcePathId,
} from "./resource-address";
import { Toast } from "./toast";
import { WorkspaceReturn } from "./workspace-return";
import { Confirmation } from "./confirmation";
import { Icon } from "./icon";
import { Tooltip } from "./tooltip";
import { RevealFocus } from "./reveal-focus";
import {
  AfterViewInit,
  Component,
  CUSTOM_ELEMENTS_SCHEMA,
  ElementRef,
  HostListener,
  Injector,
  OnDestroy,
  ViewChild,
  afterNextRender,
  inject,
  signal,
} from "@angular/core";
import { FormsModule } from "@angular/forms";
import { TranslatePipe } from "@ngx-translate/core";
import { ActivatedRoute, Router } from "@angular/router";
import { Subscription, merge } from "rxjs";
import { NoticeRepeater } from "./notice-repeater";
import type {
  CedarEmbeddableEditorElement,
  CeeConfig,
  CeeSaveSnapshot,
  CeeJsonObject,
  CeeValidationProblem,
} from "cedar-embeddable-editor";
import { Backend, HttpError, failureText, refusedRead } from "./backend.service";
import { uncertainWrite, writeRequiresRecovery } from "./write-failure";
import {
  MetadataState,
  MetadataProblem,
  problemSeverity,
} from "./metadata-state";
import { CeeLoader } from "./cee-loader";
import { can, Resource } from "./resource";
import { I18n, fallbackLanguage } from "./i18n";

import {
  sameStoredRevision,
  metadataCreateOutcome,
  metadataUpdateOutcome,
} from "./metadata-save-recovery";

import { ServerLanguage, TextPart } from "./server-text";
import { StatusRegion } from "./status-region";

export { metadataRoute, leaveMetadata } from "./metadata-route";

export function workspaceReturn(
  value: string | null,
  folder: string,
  workspaceFrontend?: string,
): string {
  const fallback =
    "/dashboard?" + new URLSearchParams({ folderId: resourceSelector(folder) });
  if (!value) return fallback;
  const trimmed = value.trim();
  if (!trimmed || trimmed.startsWith("//") || trimmed.includes("\\"))
    return fallback;
  try {
    const url = new URL(trimmed, location.origin);
    if (url.username || url.password) return fallback;
    if (url.protocol !== "https:" && url.protocol !== "http:") return fallback;
    const allowed = new Set([location.origin]);
    if (workspaceFrontend) {
      try {
        allowed.add(new URL(workspaceFrontend).origin);
      } catch {}
    }
    return allowed.has(url.origin) && /^\/(dashboard\/?|)$/.test(url.pathname)
      ? url.pathname + url.search + url.hash
      : fallback;
  } catch {
    return fallback;
  }
}
// Compare values rather than serialization property order, including exact reverts.
export function metadataKey(value: unknown): string {
  return canonicalJson(value);
}
// CEE shows one entry at a time of a repeated element or field, but a checkbox group or a
// multiple-choice list shows all of its selections in one control.
function pagesEntries(property: CeeJsonObject): boolean {
  const items = property["items"] as CeeJsonObject | undefined;
  if (property["type"] !== "array" || !items) return false;
  const inputType = (items["_ui"] as CeeJsonObject | undefined)?.["inputType"];
  return inputType !== "checkbox" && inputType !== "list";
}
/**
 * A language as a `lang` attribute takes it, or null where none is stated or the value is not a
 * well-formed tag. A template may spell its language `hu_HU`.
 */
function languageTag(value: unknown): string | null {
  if (typeof value !== "string" || !value.trim()) return null;
  try {
    return Intl.getCanonicalLocales(value.trim().replace(/_/g, "-"))[0] ?? null;
  } catch {
    return null;
  }
}
/**
 * The language a template or element declares for its own text, with `@language` in its
 * `@context`, where the model library reads it. A draft an older writer stored may hold it in the
 * schema of its instances' context instead, where the library also looks.
 */
function declaredLanguage(container: CeeJsonObject): string | null {
  const context = container["@context"] as CeeJsonObject | undefined;
  const instances = (container["properties"] as CeeJsonObject | undefined)?.[
    "@context"
  ] as CeeJsonObject | undefined;
  return (
    languageTag(context?.["@language"]) ?? languageTag(instances?.["@language"])
  );
}
// Resolve each property in its declaring parent, including repeated elements.
// Use the same label precedence as CEE's rendered field headings. A repeated element or
// field is numbered by the entry the problem is in, so two entries holding the same bad
// value read as two places.
export function metadataFieldLabel(
  template: CeeJsonObject,
  path: string[],
  occurrences: readonly number[] = [],
): string {
  return metadataFieldLabelParts(template, path, occurrences)
    .map((part) => part.text)
    .join("");
}
/**
 * The label `metadataFieldLabel` gives, in parts that each carry the language of the template text
 * they show, as CEE marks that text. A label is the text of the nearest template or element that
 * declares a language: a field's label takes its container's, and an element's the one the element
 * declares, or else its container's. A field's own `@language` is the language of its values, and
 * does not apply. A key the template does not define, and an entry's number, take the page's.
 */
export function metadataFieldLabelParts(
  template: CeeJsonObject,
  path: string[],
  occurrences: readonly number[] = [],
): TextPart[] {
  let parent = template;
  let language = declaredLanguage(template);
  let entry = 0;
  const parts: TextPart[] = [];
  for (const key of path) {
    if (parts.length) parts.push({ text: " · ", lang: null });
    const properties = parent["properties"] as CeeJsonObject | undefined;
    const property = properties?.[key] as CeeJsonObject | undefined;
    if (!property) {
      parts.push({
        text: /^\d+$/.test(key) ? `#${Number(key) + 1}` : key,
        lang: null,
      });
      continue;
    }
    const index =
      pagesEntries(property) && entry < occurrences.length
        ? occurrences[entry++]
        : undefined;
    const child = (property["items"] as CeeJsonObject | undefined) || property;
    const labels = (parent["_ui"] as CeeJsonObject | undefined)?.[
      "propertyLabels"
    ] as CeeJsonObject | undefined;
    // The parent's label for this use of the child counts only where it says something the key
    // and the child's own name do not. Templates often repeat the key there.
    const declared = labels?.[key];
    const own = child["schema:name"];
    const deployment =
      declared == null || declared === key || declared === own
        ? undefined
        : declared;
    const label = deployment ?? child["skos:prefLabel"] ?? own ?? key;
    if (String(child["@type"] ?? "").endsWith("/TemplateElement"))
      language = declaredLanguage(child) ?? language;
    parent = child;
    parts.push({
      text: index === undefined ? String(label) : `${label} ${index + 1}`,
      lang: language,
    });
  }
  return parts;
}
/**
 * Whether the template hides the field or element at `path`, or an element that holds it, from
 * the form. A problem there cannot lead to its field, because CEE does not draw it.
 */
export function metadataFieldHidden(
  template: CeeJsonObject,
  path: readonly string[],
): boolean {
  let parent = template;
  for (const key of path) {
    const property = (parent["properties"] as CeeJsonObject | undefined)?.[
      key
    ] as CeeJsonObject | undefined;
    if (!property) continue;
    const child = (property["items"] as CeeJsonObject | undefined) || property;
    if ((child["_ui"] as CeeJsonObject | undefined)?.["hidden"] === true)
      return true;
    parent = child;
  }
  return false;
}
// The minimum a repeated property declares, read where its declaring parent states it.
function declaredMinItems(
  template: CeeJsonObject,
  path: string[],
): number | undefined {
  let parent = template;
  let property: CeeJsonObject | undefined;
  for (const key of path) {
    const found = (parent["properties"] as CeeJsonObject | undefined)?.[key] as
      CeeJsonObject | undefined;
    if (!found) continue;
    property = found;
    parent = (found["items"] as CeeJsonObject | undefined) || found;
  }
  const min = property?.["minItems"];
  return typeof min === "number" ? min : undefined;
}
/**
 * The language of CEE's diagnostic for a problem: its `message`, which CEE keeps in English for
 * troubleshooting whatever language it shows, and failing that its `code`, an English identifier.
 */
export const ceeDiagnosticLanguage = "en";
/**
 * A problem's text as the page shows it, and its language.
 *
 * CEE's explanation, `displayMessage`, comes first. CEE writes it in the language Workspace
 * configures, which is the page's, and CEE ships a translation of every explanation in both of
 * Workspace's languages. So it takes the page's language, as Workspace's own words do. Only CEE's
 * diagnostic, which the page shows when an older bundle gives no explanation, is marked English.
 */
export function metadataProblemText(problem: MetadataProblem): TextPart {
  return problem.displayMessage
    ? { text: problem.displayMessage, lang: null }
    : { text: problem.message || problem.code, lang: ceeDiagnosticLanguage };
}
// Prefer CEE's localized explanation; retain the fallback for older bundles, in Workspace's words
// where it has its own.
export function metadataWarningMessage(
  template: CeeJsonObject,
  problem: MetadataProblem,
  t: (key: string, params?: Record<string, unknown>) => string,
): TextPart {
  if (typeof problem.displayMessage === "string" && problem.displayMessage)
    return { text: problem.displayMessage, lang: null };
  switch (problem.code) {
    case "required":
      return { text: t("Metadata.ProblemRequired"), lang: null };
    case "minItems": {
      const min = declaredMinItems(template, problem.path);
      if (typeof problem.value === "number" && min !== undefined)
        return {
          text: t("Metadata.ProblemMinItems", { count: problem.value, min }),
          lang: null,
        };
    }
  }
  return { text: problem.message || problem.code, lang: ceeDiagnosticLanguage };
}

/**
 * One line of the page's error or warning list, and the problem it leads to, if any. The label is
 * in parts that carry the template's language, the message is marked with `messageLanguage` when
 * that is not the page's, and a diagnostic is CEE's.
 */
export interface MetadataIssue {
  label: TextPart[];
  message: string;
  messageLanguage?: string | null;
  problem?: CeeValidationProblem;
  /** Whether the form hides the problem's field, which the list then says beside the problem. */
  hidden?: boolean;
  diagnostic?: string;
}
interface PendingMetadataUpdate {
  purpose: "save" | "access" | "acknowledgement";
  opened: CeeJsonObject;
  submitted: CeeJsonObject;
  etag: string;
  snapshot: CeeSaveSnapshot;
  typedName: string;
}
/** A create page's identity and, once Save was pressed, what its last attempt sent. */
interface PendingMetadataCreation {
  id: string;
  attempt?: {
    submitted: CeeJsonObject;
    metadata: CeeJsonObject;
    typedName: string;
    needsElementIds: boolean;
    snapshot: CeeSaveSnapshot;
  };
}

@Component({
  selector: "cedar-metadata-page",
  imports: [
    Toast,
    WorkspaceReturn,
    Icon,
    Tooltip,
    RevealFocus,
    FormsModule,
    TranslatePipe,
    ServerLanguage,
    StatusRegion,
  ],
  schemas: [CUSTOM_ELEMENTS_SCHEMA],
  templateUrl: "./metadata-editor.html",
})
export class MetadataEditor implements AfterViewInit, OnDestroy {
  readonly confirmation = inject(Confirmation);
  readonly api = inject(Backend);
  protected readonly i18n = inject(I18n);
  readonly ceeDiagnosticLanguage = ceeDiagnosticLanguage;
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly loader = inject(CeeLoader);
  private readonly injector = inject(Injector);
  @ViewChild("editorHost", { static: true })
  editorHost!: ElementRef<HTMLElement>;
  editor!: ElementRef<CedarEmbeddableEditorElement>;
  readonly loading = signal(true);
  readonly saving = signal(false);
  /** Save was requested while CEE was still validating, and runs once the validation finishes. */
  readonly saveWaiting = signal(false);
  readonly checkingSave = signal(false);
  readonly canCheckSave = signal(false);
  readonly canRecheckAccess = signal(false);
  /** The last create save failed with 401/403, so folder access can be rechecked. */
  readonly createAccessRefused = signal(false);
  /** The last update save received 412 with `deleted: true`, so reloading would only 404. */
  readonly deleted = signal(false);
  /** The last check of a save's or a create's outcome was refused because the session has ended. */
  readonly checkRefused = signal(false);
  private pendingUpdate?: PendingMetadataUpdate;
  private creation?: PendingMetadataCreation;
  private allowingDirtyDownload = false;
  private lastAutoRecheck = 0;
  private downloadListenerTarget?: EventTarget;
  readonly dirty = signal(false);
  readonly writable = signal(false);
  readonly error = signal("");
  /**
   * Loading again cannot help: CEE refused the stored template or instance as unreadable, or the
   * user may not read the instance's template.
   */
  readonly unreadable = signal(false);
  readonly notice = signal("");
  private readonly notices = new NoticeRepeater(this.notice);
  readonly revealNotice = signal("");
  private readonly revealNotices = new NoticeRepeater(this.revealNotice);
  private readonly hostEl: HTMLElement | null =
    inject<ElementRef<HTMLElement>>(ElementRef, { optional: true })?.nativeElement ?? null;
  readonly state = new MetadataState();
  readonly quality = this.state.quality;
  name = "";
  templateName = "";
  returnTo = "/dashboard";
  private folder = "";
  private template!: CeeJsonObject;
  private saved?: CeeJsonObject;
  // Until it is edited, an instance is unmodified, whether read from the server or new; only a save made here is reported as saved.
  private savedHere = false;
  private etag: string | null = null;
  private baseline = "";
  // Draft-holding validation problems (incomplete temporal, invalid duration, missing/duplicate
  // attribute name) leave `currentMetadata` unchanged, so track their fingerprint alongside it.
  private baselineDraft = "";
  // The name, trimmed, as it was when the page last matched the server. Save trims the name, so
  // spaces around it change nothing that is stored and are not an edit.
  private baselineName = "";
  private alive = true;
  private openingAccessRefused = false;
  private updatingAddress = false;
  private routeSubscription?: Subscription;
  private loadedRouteKey = "";
  private saveWaitingKey = "";
  private routeKey() {
    const mode = this.route.snapshot.paramMap.get("mode") ?? "";
    const id = this.route.snapshot.paramMap.get("id") ?? "";
    const folder =
      mode === "create"
        ? (this.route.snapshot.queryParamMap.get("folderId") ?? "")
        : "";
    return `${mode}\0${id}\0${folder}`;
  }
  private get cee() {
    return this.editor.nativeElement;
  }
  private chosenName() {
    return this.name.trim() || this.defaultName();
  }
  private acknowledgeName(typedName: string, savedName: string) {
    // A generated or normalized name belongs in the saved form, but a newer edit
    // made while the request was pending must remain untouched and dirty.
    if (this.name.trim() === typedName) this.name = savedName;
    this.baselineName = savedName;
    this.syncEditorInstanceName();
  }
  private syncEditorInstanceName(name = this.chosenName()) {
    const editor = this.editor?.nativeElement as
      | (CedarEmbeddableEditorElement & { instanceName?: string | null })
      | undefined;
    if (editor) editor.instanceName = name;
  }
  private defaultName() {
    return this.i18n.t("Metadata.DefaultName", { template: this.templateName });
  }
  async ngAfterViewInit() {
    if (this.route.paramMap && this.route.queryParamMap) {
      this.routeSubscription = merge(
        this.route.paramMap,
        this.route.queryParamMap,
      ).subscribe(() => {
        if (!this.alive || this.updatingAddress || !this.loadedRouteKey) return;
        const nextKey = this.routeKey();
        if (nextKey !== this.loadedRouteKey) {
          this.creation = undefined;
          void this.load();
        } else if (this.folder) {
          this.returnTo = workspaceReturn(
            this.route.snapshot.queryParamMap.get("returnTo"),
            this.folder,
            this.api.config?.workspaceFrontend,
          );
        }
      });
    }
    await this.load();
  }
  private async load() {
    this.loadedRouteKey = this.routeKey();
    const operation = this.state.begin("load", ["save", "recovery"]);
    this.state.reset();
    this.loading.set(true);
    this.dirty.set(false);
    this.writable.set(false);
    this.saved = undefined;
    this.etag = null;
    this.savedHere = false;
    this.baseline = "";
    this.baselineDraft = "";
    this.baselineName = "";
    this.saveWaiting.set(false);
    this.saveWaitingKey = "";
    this.notices.cancel();
    this.notice.set("");
    this.revealNotices.cancel();
    this.revealNotice.set("");
    this.checkingSave.set(false);
    this.canCheckSave.set(false);
    this.canRecheckAccess.set(false);
    this.createAccessRefused.set(false);
    this.deleted.set(false);
    this.checkRefused.set(false);
    this.pendingUpdate = undefined;
    this.openingAccessRefused = false;
    this.unreadable.set(false);
    this.error.set("");
    this.detachEditorListeners(this.editor?.nativeElement);
    // Resolve returnTo before async init so Back stays accurate even if init or load fails.
    const initialFolder = this.route.snapshot.queryParamMap.get("folderId") || "";
    this.returnTo = workspaceReturn(
      this.route.snapshot.queryParamMap.get("returnTo"),
      initialFolder || this.folder,
      this.api.config?.workspaceFrontend,
    );
    try {
      if (!(await this.api.init()) || !operation.current()) return;
      this.folder =
        initialFolder ||
        this.api.profile.homeFolderId;
      this.returnTo = workspaceReturn(
        this.route.snapshot.queryParamMap.get("returnTo"),
        this.folder,
        this.api.config?.workspaceFrontend,
      );
      const id = this.route.snapshot.paramMap.get("id")!;
      const mode = this.route.snapshot.paramMap.get("mode");
      const configResponse = await fetch(
        "/config/embeddable-editor-config.json",
        { cache: "no-store", signal: operation.signal },
      );
      const unavailable = () =>
        new Error(this.i18n.t("Metadata.ConfigurationUnavailable"));
      if (!configResponse.ok) throw unavailable();
      // A body cut short or unreadable is as unavailable as a refused one.
      const served = await configResponse.json().catch(() => {
        throw unavailable();
      });
      const config: CeeConfig = {
        ...served,
        wrapFieldNames: true,
        showTemplateDescription: true,
        trustTemplateRichText: false,
      };
      if (!operation.current()) return;
      let saved: CeeJsonObject | undefined,
        etag: string | null = null,
        template: CeeJsonObject,
        writable: boolean;
      // Leaving the page or opening another ends these reads.
      const read = <T>(path: string) =>
        this.api.request<T>(
          path,
          "GET",
          undefined,
          undefined,
          operation.signal,
        );
      if (mode === "edit") {
        const path =
          "/template-instances/" + encodeURIComponent(resourcePathId(id));
        const [instance, report] = await Promise.all([
          read<CeeJsonObject>(path),
          read<Resource>(path + "/report"),
        ]);
        if (!operation.current()) return;
        saved = instance.data;
        etag = instance.etag;
        writable = can(report.data, "updateResource");
        const templateId = saved?.["schema:isBasedOn"];
        if (typeof templateId !== "string" || !templateId.trim())
          throw new Error(this.i18n.t("Metadata.NoTemplate"));
        try {
          template = (
            await read<CeeJsonObject>(
              "/templates/" + encodeURIComponent(resourcePathId(templateId)),
            )
          ).data;
        } catch (e) {
          // An instance can be shared with someone its template is not. The server's own refusal
          // speaks of "the artifact", which reads as the instance this page opened.
          if (refusedRead(e)) {
            this.openingAccessRefused = true;
            this.unreadable.set(true);
            throw new Error(this.i18n.t("Errors.TemplateUnreadable"));
          }
          throw e;
        }
      } else {
        const [result, folder] = await Promise.all([
          read<CeeJsonObject>(
            "/templates/" + encodeURIComponent(resourcePathId(id)),
          ),
          read<Resource>(
            "/folders/" + encodeURIComponent(resourcePathId(this.folder)),
          ),
        ]);
        template = result.data;
        writable = can(folder.data, "createInFolder");
      }
      if (!operation.current()) return;
      if (
        !template ||
        typeof template["@id"] !== "string" ||
        !template["@id"].trim()
      )
        throw new Error(this.i18n.t("Metadata.NoTemplate"));
      await this.loader.load();
      if (!operation.current()) return;
      this.editor = new ElementRef(
        this.loader.mountEditor(this.editorHost.nativeElement),
      );
      this.saved = saved;
      this.etag = etag;
      this.template = template;
      this.writable.set(writable);
      this.state.reloadRequired.set(false);
      this.state.clearServer();
      this.templateName = String(
        template["schema:name"] || this.i18n.t("Common.Untitled"),
      );
      this.name = saved
        ? String(saved["schema:name"] || "")
        : this.defaultName();
      this.cee.config = {
        ...config,
        readOnlyMode: !writable,
        trustTemplateRichText: false,
        defaultLanguage: this.i18n.language,
        fallbackLanguage,
      };
      let ceeRefused = false;
      let ceeReadyResolve: (() => void) | null = null;
      const ceeReady = new Promise<void>((resolve) => {
        ceeReadyResolve = resolve;
      });
      this.cee.eventHandler = {
        ready: () => {
          ceeReadyResolve?.();
          ceeReadyResolve = null;
          if (!operation.current() || this.loading()) return;
          this.refreshQuality();
          if (!this.dirty() && !this.savedHere && !this.saving()) {
            this.baseline = metadataKey(this.cee.currentMetadata);
            this.baselineDraft = this.draftProblemsKey();
          }
        },
        error: () => {
          if (Object.keys(this.cee.currentMetadata ?? {}).length === 0) ceeRefused = true;
        },
      };
      this.syncEditorInstanceName();
      if (saved)
        this.cee.templateAndInstanceObject = {
          templateObject: template,
          instanceObject: saved,
        };
      else this.cee.templateObject = template;
      // CEE builds no form for an artifact it cannot read, such as a template whose child is stored
      // under a reserved key. It then holds no artifact, so its metadata is empty straight after the
      // assignment, which its public API names as the sign of a refusal.
      if (ceeRefused || Object.keys(this.cee.currentMetadata ?? {}).length === 0) {
        this.unreadable.set(true);
        throw new Error(
          this.i18n.t(
            saved
              ? "Metadata.UnreadableInstance"
              : "Metadata.UnreadableTemplate",
          ),
        );
      }
      await Promise.race([
        ceeReady,
        new Promise<void>((resolve) => setTimeout(resolve, 0)),
      ]);
      if (!operation.current()) return;
      this.attachEditorListeners(this.cee);
      this.syncEditorInstanceName();
      this.refreshQuality();
      this.baseline = metadataKey(this.cee.currentMetadata);
      this.baselineDraft = this.draftProblemsKey();
      this.baselineName = this.name.trim();
      this.dirty.set(false);
      this.savedHere = false;
      this.notices.cancel();
      this.notice.set("");
      this.loading.set(false);
      operation.finish();
    } catch (e) {
      if (!operation.current()) return;
      operation.fail(e);
      this.state.loadFailed.set(true);
      this.dirty.set(false);
      this.writable.set(false);
      this.openingAccessRefused ||=
        e instanceof HttpError && [401, 403].includes(e.status);
      this.error.set(
        e instanceof HttpError
          ? failureText(e, this.i18n)
          : e instanceof Error
            ? e.message
            : String(e),
      );
    }
  }
  get canRecheckOpeningAccess() {
    return (
      this.alive &&
      (this.state.loadFailed()
        ? this.openingAccessRefused
        : !this.loading() && !this.writable()) &&
      !this.state.reloadRequired() &&
      !this.dirty()
    );
  }
  async recheckOpeningAccess() {
    if (!this.canRecheckOpeningAccess || this.saving() || this.checkingSave())
      return;
    const held = this.focusedControl();
    await this.load();
    this.scheduleRestoreFocus(held);
  }
  async reload() {
    if (
      !this.alive ||
      this.saving() ||
      this.checkingSave() ||
      this.state.uncertainCreation()
    )
      return;
    this.saveWaiting.set(false);
    this.saveWaitingKey = "";
    const held = this.focusedControl();
    const decision = this.state.checkpoint();
    const draft = this.editor ? this.draftKey() : null;
    if (
      this.dirty() &&
      !(await this.confirmation.confirm(this.i18n.t("Metadata.DiscardChanges")))
    )
      return;
    if (
      decision() &&
      !this.saving() &&
      !this.state.uncertainCreation() &&
      draft === (this.editor ? this.draftKey() : null)
    ) {
      await this.load();
      this.scheduleRestoreFocus(held);
    }
  }
  private draftProblemsKey() {
    const problems = (this.quality()?.problems ?? []).filter(
      (p) =>
        p.origin !== "server" &&
        (p.code === "incompleteValue" ||
          p.code === "invalidDuration" ||
          p.code === "invalidNumeric" ||
          p.code === "missingAttributeName" ||
          p.code === "duplicateAttributeName"),
    );
    return problems.length
      ? canonicalJson(
          problems.map((p) => [
            p.code,
            p.path,
            p.occurrences,
            p.value ?? null,
            p.message,
          ]),
        )
      : "";
  }
  private draftKey(
    metadata = this.cee.currentMetadata,
    name = this.name,
  ) {
    return metadataKey([metadata, name, this.draftProblemsKey()]);
  }
  private attachEditorListeners(element: CedarEmbeddableEditorElement) {
    element.addEventListener("metadataChange", this.metadataChanged);
    element.addEventListener("change", this.changed);
    element.addEventListener("validationChange", this.validated);
    const target: EventTarget = element.shadowRoot ?? element;
    this.downloadListenerTarget = target;
    target.addEventListener("click", this.interceptDirtyDownload, true);
  }
  private detachEditorListeners(
    element: CedarEmbeddableEditorElement | undefined,
  ) {
    element?.removeEventListener("metadataChange", this.metadataChanged);
    element?.removeEventListener("change", this.changed);
    element?.removeEventListener("validationChange", this.validated);
    this.downloadListenerTarget?.removeEventListener(
      "click",
      this.interceptDirtyDownload,
      true,
    );
    this.downloadListenerTarget = undefined;
    if (element) element.eventHandler = null;
  }
  private static readonly INSTANCE_DOWNLOAD_IDS = new Set([
    "instance",
    "instanceYaml",
    "instanceYamlCompact",
    "instanceTurtle",
    "instanceNQuads",
    "dataQuality",
  ]);
  private readonly interceptDirtyDownload = (event: Event) => {
    if (this.allowingDirtyDownload || !this.dirty() || !this.alive) return;
    const path = typeof event.composedPath === "function" ? event.composedPath() : [event.target];
    const button = path.find(
      (node): node is HTMLButtonElement =>
        node instanceof Element && node.matches("button[data-download]"),
    );
    if (!button) return;
    const downloadId = button.getAttribute("data-download") || "";
    if (!MetadataEditor.INSTANCE_DOWNLOAD_IDS.has(downloadId)) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    this.dismissDownloadMenu(button);
    void this.confirmDirtyDownload(button, downloadId);
  };
  private dismissDownloadMenu(button: HTMLButtonElement) {
    const root = this.editor?.nativeElement.shadowRoot ?? this.editor?.nativeElement;
    const backdrop = root?.querySelector<HTMLElement>(
      ".cdk-overlay-backdrop.cdk-overlay-backdrop-showing",
    );
    if (backdrop) {
      backdrop.click();
      return;
    }
    const menu = button.closest<HTMLElement>('[role="menu"], .cdk-overlay-pane');
    if (menu) {
      menu.dispatchEvent(
        new KeyboardEvent("keydown", { key: "Escape", bubbles: true, composed: true }),
      );
    }
  }
  private async confirmDirtyDownload(button: HTMLButtonElement, downloadId: string) {
    const decision = this.state.checkpoint();
    const accepted = await this.confirmation.confirm(
      this.i18n.t("Metadata.DownloadUnsaved"),
    );
    if (!accepted || !this.alive || !decision()) return;
    this.syncEditorInstanceName();
    const root = this.editor?.nativeElement.shadowRoot ?? this.editor?.nativeElement;
    const usable = (candidate: HTMLButtonElement | null): candidate is HTMLButtonElement =>
      !!candidate &&
      (candidate.isConnected || !!root?.contains(candidate)) &&
      (typeof candidate.checkVisibility !== "function" || candidate.checkVisibility());
    let target: HTMLButtonElement | null = usable(button) ? button : null;
    if (!target) {
      const trigger = root?.querySelector<HTMLButtonElement>(".download-trigger");
      if (trigger) {
        trigger.click();
        for (let attempt = 0; attempt < 5 && !target; attempt++) {
          await new Promise<void>((resolve) => setTimeout(resolve, 10));
          if (!this.alive || !decision()) return;
          const found =
            root?.querySelector<HTMLButtonElement>(
              `button[data-download="${downloadId}"]`,
            ) ?? null;
          if (usable(found)) target = found;
        }
      }
    }
    if (!target) return;
    this.allowingDirtyDownload = true;
    try {
      target.click();
    } finally {
      this.allowingDirtyDownload = false;
    }
  }
  private readonly metadataChanged = (event?: Event) => {
    // Once a CEE build emits `metadataChange`, detach the deprecated `change` alias so edits handle once.
    this.editor?.nativeElement.removeEventListener("change", this.changed);
    const origin = (event as CustomEvent<{ origin?: string }> | undefined)?.detail?.origin;
    if (origin === "normalization") {
      if (this.loading() || !this.alive) return;
      this.refreshQuality();
      if (!this.dirty()) {
        this.baseline = metadataKey(this.cee.currentMetadata);
        this.baselineDraft = this.draftProblemsKey();
      }
      return;
    }
    this.changed();
  };
  private refreshQuality(key = () => this.draftKey()) {
    try {
      this.state.observe(this.cee.dataQualityReport, key);
    } catch {
      this.state.observe(null, "unavailable");
    }
  }
  readonly validated = () => {
    if (this.loading() || !this.alive) return;
    this.refreshQuality();
    if (this.writable()) {
      const metadata = this.cee.currentMetadata;
      this.dirty.set(
        metadataKey(metadata) !== this.baseline ||
          this.name.trim() !== this.baselineName ||
          this.draftProblemsKey() !== this.baselineDraft,
      );
    }
    this.resumeSave();
  };
  readonly changed = () => {
    if (this.loading() || !this.alive) return;
    this.syncEditorInstanceName();
    const metadata = this.cee.currentMetadata;
    const name = this.name;
    let key: string | undefined;
    const currentKey = () => (key ??= this.draftKey(metadata, name));
    this.refreshQuality(currentKey);
    if (this.saveWaiting() && currentKey() !== this.saveWaitingKey) {
      this.saveWaiting.set(false);
      this.saveWaitingKey = "";
    }
    this.dirty.set(
      metadataKey(metadata) !== this.baseline ||
        name.trim() !== this.baselineName ||
        this.draftProblemsKey() !== this.baselineDraft,
    );
    this.notices.cancel();
    this.notice.set("");
    this.resumeSave();
  };
  /** Run the save that waited for CEE's validation, once the report says it has finished. */
  private resumeSave() {
    if (!this.saveWaiting() || this.quality()?.pendingValidation) return;
    this.saveWaiting.set(false);
    this.saveWaitingKey = "";
    void this.save();
  }

  private focusedControl(): HTMLElement | null {
    let el: Element | null = typeof document !== "undefined" ? document.activeElement : null;
    while (el?.shadowRoot?.activeElement) el = el.shadowRoot.activeElement;
    return el instanceof HTMLElement && el !== document.body ? el : null;
  }
  private scheduleRestoreFocus(held: HTMLElement | null) {
    if (!held || !this.hostEl) return;
    afterNextRender(
      () =>
        queueMicrotask(() => {
          if (!this.alive || !this.hostEl) return;
          const current = this.focusedControl();
          if (current && !(current as HTMLButtonElement).disabled && current.isConnected) return;
          const candidates: Array<HTMLElement | null> = [
            held,
            this.hostEl.querySelector<HTMLElement>("#button-save-metadata"),
            this.hostEl.querySelector<HTMLElement>(".alert button:not(:disabled)"),
            this.hostEl.querySelector<HTMLElement>("#instance-name"),
          ];
          for (const candidate of candidates) {
            if (candidate && candidate.isConnected && !(candidate as HTMLButtonElement).disabled) {
              candidate.focus({ preventScroll: true });
              return;
            }
          }
        }),
      { injector: this.injector },
    );
  }

  get canSignInAgain() {
    return (
      (this.state.loadFailed() && this.openingAccessRefused) ||
      this.canRecheckOpeningAccess ||
      this.canRecheckAccess() ||
      this.checkRefused() ||
      this.createAccessRefused()
    );
  }
  signInAgain() {
    if (this.saving() || this.checkingSave()) return;
    this.api.signIn();
  }
  private withSavedDescription(metadata: CeeJsonObject): CeeJsonObject {
    const result = { ...metadata };
    // Workspace owns the description. CEE can still expose an empty one after a create.
    const description = this.saved?.["schema:description"];
    if (description !== undefined) result["schema:description"] = description;
    return result;
  }
  /**
   * The translation key for the notice beside a form the user cannot save. New metadata is
   * read-only when its destination folder refuses creation, which another folder or a granted
   * permission can resolve.
   */
  get readOnlyNotice() {
    return this.saved
      ? "Metadata.ReadOnlyAccess"
      : "Metadata.DestinationDenied";
  }
  /** The translation key for the toolbar's save status. */
  get saveStatus() {
    if (this.state.loadFailed()) return "Metadata.LoadFailed";
    if (this.loading()) return "Common.Loading";
    if (this.saving()) return "Common.Saving";
    if (this.saveWaiting()) return "Metadata.Validating";
    if (this.deleted()) return "Metadata.DeletedStatus";
    if (this.state.reloadRequired())
      return this.unblockedWithoutReload
        ? "Metadata.SavingBlocked"
        : "Metadata.ReloadRequired";
    if (!this.writable()) return "Metadata.ReadOnly";
    return this.dirty()
      ? "Metadata.ModifiedStatus"
      : this.savedHere
        ? "Metadata.SavedStatus"
        : "Metadata.UnmodifiedStatus";
  }
  /**
   * Saving is blocked, but a reload is not the way forward. An uncertain create cannot be reloaded,
   * and Check save status or Recheck access can unblock Save while keeping the edits.
   */
  private get unblockedWithoutReload() {
    return (
      this.state.uncertainCreation() ||
      this.canCheckSave() ||
      this.canRecheckAccess()
    );
  }
  /**
   * Save is refused because the page lists errors, rather than while it loads or saves. While CEE
   * is still validating, its report cannot say whether the instance can be saved, and Save waits
   * for the answer instead.
   */
  get saveRefused() {
    const quality = this.quality();
    return (
      !this.loading() &&
      !this.saving() &&
      ((quality?.canSave === false && !quality.pendingValidation) ||
        this.validationErrors.length > 0 ||
        this.state.reloadRequired())
    );
  }
  /** Save is drawn as disabled, and ignores activation. */
  get saveDisabled() {
    const quality = this.quality();
    return (
      this.loading() ||
      this.saving() ||
      (quality?.canSave === false && !quality.pendingValidation) ||
      this.validationErrors.length > 0 ||
      this.state.reloadRequired()
    );
  }
  /**
   * Save is refused only because the page lists errors, which only its help explains. It is then
   * marked aria-disabled rather than disabled, so it keeps focus and a keyboard reaches that help.
   * A required reload explains itself in an alert, and Save stays disabled.
   */
  get saveRefusedByErrors() {
    return this.saveRefused && !this.state.reloadRequired();
  }
  /** Why Save is refused, when only its help says so, then the summary of the errors. */
  get saveDescription() {
    const ids = [
      ...(this.saveRefusedByErrors ? ["metadata-save-help"] : []),
      ...(this.validationErrors.length ? ["metadata-errors-summary"] : []),
    ];
    return ids.join(" ") || null;
  }
  get missingRequired() {
    const q = this.quality();
    return Math.max(
      0,
      (q?.requiredFieldValueCount || 0) -
        (q?.nonNullRequiredFieldValueCount || 0),
    );
  }
  get validationWarnings(): MetadataIssue[] {
    const q = this.quality();
    const problems = (q?.problems || []).filter(
      (p) => problemSeverity(p as MetadataProblem) === "warning",
    );
    const items: MetadataIssue[] = problems.map((p) => {
      const message = metadataWarningMessage(this.template, p, (key, params) =>
        this.i18n.t(key, params),
      );
      return {
        label: this.issueLabel(p),
        message: message.text,
        messageLanguage: message.lang,
        problem: p.path.length ? p : undefined,
        hidden: metadataFieldHidden(this.template, p.path),
      };
    });
    if (this.missingRequired && !problems.some((p) => p.code === "required"))
      items.push({
        label: [{ text: this.i18n.t("Metadata.Label"), lang: null }],
        message: this.i18n.counted(
          "Metadata.RequiredMissing",
          this.missingRequired,
        ),
      });
    return items;
  }
  get validationErrors(): MetadataIssue[] {
    const q = this.quality();
    const items: MetadataIssue[] = (q?.problems || [])
      .filter((p) => problemSeverity(p as MetadataProblem) === "error")
      .map((p) => {
        const message: TextPart =
          p.code === "reportUnavailable"
            ? { text: this.i18n.t("Metadata.ReviewInvalid"), lang: null }
            : metadataProblemText(p);
        return {
          label: this.issueLabel(p),
          message: message.text,
          messageLanguage: message.lang,
          diagnostic:
            p.displayMessage && p.displayMessage !== p.message
              ? p.message
              : undefined,
          problem: p.path.length ? p : undefined,
          hidden: metadataFieldHidden(this.template, p.path),
        };
      });
    if (
      q?.canSave === false &&
      q.isValid === false &&
      !q.pendingValidation &&
      !items.length &&
      !this.validationWarnings.length
    )
      items.push({
        label: [{ text: this.i18n.t("Metadata.Label"), lang: null }],
        message: this.i18n.t("Metadata.ReviewInvalid"),
      });
    return items;
  }
  private issueLabel(problem: CeeValidationProblem): TextPart[] {
    const label = metadataFieldLabelParts(
      this.template,
      problem.path,
      problem.occurrences,
    );
    return label.some((part) => part.text)
      ? label
      : [{ text: problem.field || this.i18n.t("Metadata.Label"), lang: null }];
  }
  /** Take the user to the field a listed problem is about, on whichever page and entry holds it. */
  async reveal(issue: MetadataIssue) {
    if (!issue.problem || !this.cee.reveal) return;
    const shown = await this.cee.reveal(issue.problem);
    if (!this.alive || shown) return;
    this.revealNotices.show(
      this.i18n.t(
        issue.hidden ? "Metadata.FieldHidden" : "Metadata.RevealUnavailable",
      ),
    );
  }
  async save() {
    if (
      !this.alive ||
      this.loading() ||
      this.saving() ||
      this.checkingSave() ||
      !this.writable() ||
      this.state.reloadRequired()
    )
      return;
    this.refreshQuality();
    // A save requested while CEE is still validating waits, and `resumeSave` runs it afterwards.
    const waiting = this.quality()?.pendingValidation === true;
    this.saveWaiting.set(waiting);
    this.saveWaitingKey = waiting ? this.draftKey() : "";
    if (
      this.saveWaiting() ||
      this.quality()?.canSave === false ||
      this.validationErrors.length
    )
      return;
    const held = this.focusedControl();
    const operation = this.state.begin("save");
    const submittedKey = this.draftKey();
    this.saving.set(true);
    this.createAccessRefused.set(false);
    this.deleted.set(false);
    this.error.set("");
    this.notices.cancel();
    this.notice.set("");
    let attempted = false;
    let pendingUpdate: PendingMetadataUpdate | undefined;
    let creation: PendingMetadataCreation | undefined;
    try {
      if (this.saved && !this.etag) {
        this.state.reloadRequired.set(true);
        throw new Error(this.i18n.t("Metadata.NoRevision"));
      }
      this.syncEditorInstanceName();
      const snapshot = this.cee.captureSave();
      if (!snapshot)
        throw new Error(this.i18n.t("Metadata.UnreadableInstance"));
      const current = snapshot.metadata;
      let baseline = metadataKey(current);
      const name = this.chosenName();
      const typedName = this.name.trim();
      const metadata = this.withSavedDescription(
        JsonSourcePolicy.clone(current),
      );
      metadata["schema:name"] = name;
      const templateId = this.template["@id"];
      if (templateId !== undefined) metadata["schema:isBasedOn"] = templateId;
      let path: string;
      if (this.saved) {
        const savedId = this.saved["@id"];
        if (savedId !== undefined) metadata["@id"] = savedId;
        for (const key of ["pav:createdOn", "pav:createdBy"] as const) {
          const stamped = this.saved[key];
          if (stamped !== undefined && stamped !== null)
            metadata[key] = stamped;
        }
        path =
          "/template-instances/" +
          encodeURIComponent(resourcePathId(String(this.saved["@id"])));
      } else {
        metadata["schema:description"] ||= String(
          this.template["schema:description"] || "",
        );
        // Every attempt creates under the one identity, so a repeat can never make a second
        // instance, and a lost reply is settled by reading that identity. Until the deployment's
        // base is known no identity can be minted, and the server mints one as it always has.
        const id = this.creation?.id ?? mintResourceId("template-instances");
        const folder =
          "?folder_id=" + encodeURIComponent(resourceSelector(this.folder));
        path = "/template-instances" + folder;
        if (id) {
          metadata["@id"] = id;
          creation = this.creation = {
            id,
            attempt: {
              submitted: JsonSourcePolicy.clone(metadata),
              metadata: snapshot.metadata,
              typedName,
              needsElementIds: snapshot.needsElementIds,
              snapshot,
            },
          };
          path =
            "/template-instances/" +
            encodeURIComponent(resourcePathId(id)) +
            folder;
        }
      }
      if (this.saved && this.etag)
        pendingUpdate = {
          purpose: "save",
          opened: JsonSourcePolicy.clone(this.saved),
          submitted: JsonSourcePolicy.clone(metadata),
          etag: this.etag,
          snapshot,
          typedName,
        };
      attempted = true;
      // A create carries no revision. Its identity is new, and the server refuses a repeat.
      const reply = await this.api.request<CeeJsonObject>(
        path,
        this.saved || creation ? "PUT" : "POST",
        metadata,
        this.saved ? this.etag : null,
      );
      if (!operation.current()) return;
      if (
        !reply.data ||
        typeof reply.data["@id"] !== "string" ||
        !reply.data["@id"].trim() ||
        ((this.saved || creation) && reply.data["@id"] !== metadata["@id"])
      ) {
        this.state.reloadRequired.set(true);
        this.state.uncertainCreation.set(!this.saved);
        throw new Error(this.i18n.t("Metadata.SaveUnconfirmed"));
      }
      if (creation) this.creation = undefined;
      const confirmedUpdate = pendingUpdate;
      pendingUpdate = undefined;
      // Write acknowledgements may be resource summaries. Retain submitted metadata
      // that the server does not repeat, while accepting its authoritative fields.
      this.saved = { ...metadata, ...reply.data };
      this.savedHere = true;
      this.etag = reply.etag;
      let identityRecovery = false;
      if (snapshot.needsElementIds) {
        try {
          if (!reply.etag)
            throw new Error(this.i18n.t("Metadata.SavedIdentityUnavailable"));
          const stored = await this.api.request<CeeJsonObject>(
            "/template-instances/" +
              encodeURIComponent(resourcePathId(String(this.saved["@id"]))),
          );
          if (!operation.current()) return;
          if (
            !sameStoredRevision(reply.etag, stored.etag) ||
            stored.data["@id"] !== this.saved["@id"]
          )
            throw new Error(this.i18n.t("Metadata.SavedIdentityUnavailable"));
          baseline = metadataKey(snapshot.acknowledge(stored.data));
          this.saved = stored.data;
        } catch {
          if (!operation.current()) return;
          identityRecovery = true;
        }
      }
      this.state.reloadRequired.set(!reply.etag || identityRecovery);
      if (this.state.reloadRequired()) {
        // A create was opened at no revision, so its check compares what is stored with what was
        // sent rather than revisions.
        this.pendingUpdate = {
          ...(confirmedUpdate ?? {
            opened: this.saved,
            submitted: metadata,
            etag: "",
            snapshot,
            typedName,
          }),
          purpose: "acknowledgement",
        };
        this.canCheckSave.set(true);
      }
      this.state.clearServer();
      this.baseline = baseline;
      this.baselineDraft = "";
      this.acknowledgeName(
        typedName,
        String(this.saved["schema:name"] ?? name),
      );
      if (!(await this.moveToEditAddress(operation))) return;
      operation.finish();
      this.changed();
      if (this.canCheckSave())
        this.error.set(this.i18n.t("Metadata.SavedVerificationUnavailable"));
      else if (identityRecovery)
        this.error.set(this.i18n.t("Metadata.SavedIdentityUnavailable"));
      else if (!reply.etag) this.error.set(this.i18n.t("Metadata.NoRevision"));
      this.notices.show(
        this.i18n.t(
          this.dirty() ? "Metadata.SavedWithChanges" : "Common.Saved",
        ),
      );
    } catch (e) {
      if (!operation.current()) return;
      operation.fail(e);
      this.refreshQuality();
      const accessRefused =
        e instanceof HttpError && [401, 403].includes(e.status);
      if (pendingUpdate && (uncertainWrite(e) || accessRefused)) {
        this.pendingUpdate = {
          ...pendingUpdate,
          purpose: accessRefused ? "access" : "save",
        };
        this.canCheckSave.set(!accessRefused);
        this.canRecheckAccess.set(accessRefused);
      } else if (!pendingUpdate && accessRefused) {
        this.createAccessRefused.set(true);
        this.canRecheckAccess.set(true);
      }
      if (e instanceof HttpError && e.status === 412 && e.deleted) {
        this.deleted.set(true);
      }
      // A create refused because its identity is already taken may have been committed by an
      // earlier attempt, so it is no more a failure than a lost reply is.
      const occupied =
        !!creation && e instanceof HttpError && [412, 428].includes(e.status);
      const unknown = attempted && (uncertainWrite(e) || occupied);
      if (attempted && writeRequiresRecovery(e)) {
        this.state.reloadRequired.set(true);
        if (!this.saved && unknown) {
          this.state.uncertainCreation.set(true);
          // Only an identity can be looked up.
          this.canCheckSave.set(!!creation);
        }
      }
      if (e instanceof HttpError) {
        this.state.reject(e.validationReport, submittedKey, this.template);
      }
      // A conflict here leaves the edits on screen, which only this editor can say.
      this.error.set(
        unknown
          ? this.i18n.t(
              this.saved || creation
                ? "Metadata.SaveUnconfirmed"
                : "Metadata.LegacySaveUnconfirmed",
            )
          : e instanceof HttpError && e.status === 412
            ? this.i18n.t(
                e.deleted ? "Metadata.ItemDeleted" : "Metadata.ItemChanged",
              )
            : e instanceof Error
              ? e.message
              : String(e),
      );
    } finally {
      if (operation.current()) {
        this.saving.set(false);
        this.scheduleRestoreFocus(held);
      }
    }
  }
  /**
   * Show the saved instance at its edit address. Answers whether the operation is current.
   */
  private async moveToEditAddress(operation: { current(): boolean }) {
    const id = resourcePathId(String(this.saved!["@id"]));
    // Keep the CEE element, focus and any edits made while the save was pending.
    // Update the router as well as browser history: otherwise cancelling a
    // later navigation restores the original create URL. The same route
    // component is reused, so the CEE element and its working form survive.
    this.updatingAddress = true;
    try {
      await this.router.navigateByUrl(
        "/instances/edit/" +
          encodeURIComponent(id) +
          "?" +
          new URLSearchParams({
            folderId: resourceSelector(this.folder),
            returnTo: this.returnTo,
          }),
        { replaceUrl: true },
      );
    } finally {
      this.updatingAddress = false;
    }
    this.loadedRouteKey = this.routeKey();
    return operation.current();
  }
  /**
   * Settle a create whose outcome is unknown by reading the identity it was sent under. Found: the
   * instance exists and this page adopts it, keeping later edits as unsaved changes. Not found: it was
   * not created, and Save sends the same identity again. Anything else leaves Save blocked. The check
   * can be repeated, and a refusal of the session offers Sign in again.
   */
  private async checkCreation() {
    const creation = this.creation;
    if (
      !this.alive ||
      !creation ||
      this.loading() ||
      this.saving() ||
      this.checkingSave()
    )
      return;
    const held = this.focusedControl();
    const operation = this.state.begin("recovery");
    this.checkingSave.set(true);
    this.checkRefused.set(false);
    this.error.set(this.i18n.t("Metadata.CheckingSave"));
    try {
      const path =
        "/template-instances/" +
        encodeURIComponent(resourcePathId(creation.id));
      const [stored, report] = await Promise.allSettled([
        this.api.request<CeeJsonObject>(
          path,
          "GET",
          undefined,
          undefined,
          operation.signal,
        ),
        this.api.request<Resource>(
          path + "/report",
          "GET",
          undefined,
          undefined,
          operation.signal,
        ),
      ]);
      if (!operation.current()) return;
      if (stored.status === "rejected") {
        if (
          !(stored.reason instanceof HttpError) ||
          stored.reason.status !== 404
        )
          throw stored.reason;
        this.state.uncertainCreation.set(false);
        this.state.reloadRequired.set(false);
        this.canCheckSave.set(false);
        this.error.set(this.i18n.t("Metadata.CreateNotSaved"));
        operation.finish();
        return;
      }
      if (report.status === "rejected") throw report.reason;
      // A check that settles nothing still ends, and leaves Save blocked.
      if (!can(report.value.data, "updateResource")) {
        this.error.set(this.i18n.t("Metadata.RecoveryReadOnly"));
        operation.finish();
        return;
      }
      const latest = stored.value;
      const result = metadataCreateOutcome(creation, latest, this.template);
      if (result === "unresolved") {
        this.error.set(this.i18n.t("Metadata.RecoveryUnresolved"));
        operation.finish();
        return;
      }
      // CEE binds the identities the server minted for new elements to the submitted occurrences,
      // keeping later edits. A stored instance holding other values leaves the form modified.
      const attempt = creation.attempt;
      let identityRecovery = false;
      let acknowledged: CeeJsonObject | undefined;
      if (attempt?.needsElementIds)
        try {
          acknowledged = attempt.snapshot.acknowledge(latest.data);
        } catch {
          identityRecovery = true;
        }
      if (result === "saved" && attempt) {
        this.baseline = metadataKey(acknowledged ?? attempt.metadata);
        this.baselineDraft = "";
        this.acknowledgeName(
          attempt.typedName,
          String(
            latest.data["schema:name"] ??
              attempt.submitted["schema:name"] ??
              attempt.typedName,
          ),
        );
      } else {
        this.baseline = metadataKey(latest.data);
        this.baselineDraft = "";
        this.baselineName = String(latest.data["schema:name"] ?? "");
      }
      this.creation = undefined;
      this.saved = latest.data;
      this.etag = latest.etag;
      this.savedHere = true;
      this.state.uncertainCreation.set(false);
      this.state.reloadRequired.set(identityRecovery);
      this.state.clearServer();
      this.canCheckSave.set(false);
      if (!(await this.moveToEditAddress(operation))) return;
      this.changed();
      this.error.set(
        identityRecovery
          ? this.i18n.t("Metadata.SavedIdentityUnavailable")
          : "",
      );
      this.notices.show(
        this.i18n.t(
          this.dirty() ? "Metadata.SavedWithChanges" : "Metadata.SaveConfirmed",
        ),
      );
      operation.finish();
    } catch (error) {
      if (!operation.current()) return;
      operation.fail(error);
      this.checkRefused.set(error instanceof HttpError && error.status === 401);
      this.error.set(this.i18n.t("Metadata.RecoveryUnavailable"));
    } finally {
      if (operation.current()) {
        this.checkingSave.set(false);
        this.scheduleRestoreFocus(held);
      }
    }
  }
  async checkSaveStatus() {
    if (this.creation && this.state.uncertainCreation())
      return this.checkCreation();
    if (this.createAccessRefused()) {
      if (!this.alive || this.loading() || this.saving() || this.checkingSave())
        return;
      const held = this.focusedControl();
      const operation = this.state.begin("recovery");
      this.checkingSave.set(true);
      this.checkRefused.set(false);
      this.error.set(this.i18n.t("Metadata.CheckingAccess"));
      try {
        const folder = await this.api.request<Resource>(
          "/folders/" + encodeURIComponent(resourcePathId(this.folder)),
          "GET",
          undefined,
          undefined,
          operation.signal,
        );
        if (!operation.current()) return;
        if (!can(folder.data, "createInFolder")) {
          this.error.set(this.i18n.t("Metadata.DestinationDenied"));
          operation.finish();
          return;
        }
        this.createAccessRefused.set(false);
        this.canRecheckAccess.set(false);
        this.state.reloadRequired.set(false);
        this.error.set("");
        this.notices.show(this.i18n.t("Metadata.AccessRestoredCreate"));
        operation.finish();
      } catch (error) {
        if (!operation.current()) return;
        operation.fail(error);
        this.checkRefused.set(error instanceof HttpError && error.status === 401);
        this.error.set(this.i18n.t("Metadata.AccessUnavailable"));
      } finally {
        if (operation.current()) {
          this.checkingSave.set(false);
          this.scheduleRestoreFocus(held);
        }
      }
      return;
    }
    const pending = this.pendingUpdate;
    if (
      !this.alive ||
      !pending ||
      this.loading() ||
      this.saving() ||
      this.checkingSave()
    )
      return;
    const held = this.focusedControl();
    const operation = this.state.begin("recovery");
    this.checkingSave.set(true);
    this.checkRefused.set(false);
    const access = pending.purpose === "access";
    this.error.set(
      this.i18n.t(access ? "Metadata.CheckingAccess" : "Metadata.CheckingSave"),
    );
    try {
      const path =
        "/template-instances/" +
        encodeURIComponent(resourcePathId(String(pending.opened["@id"])));
      const [latest, report] = await Promise.all([
        this.api.request<CeeJsonObject>(
          path,
          "GET",
          undefined,
          undefined,
          operation.signal,
        ),
        this.api.request<Resource>(
          path + "/report",
          "GET",
          undefined,
          undefined,
          operation.signal,
        ),
      ]);
      if (!operation.current()) return;
      // A check that settles nothing still ends, and leaves Save blocked.
      if (!can(report.data, "updateResource")) {
        this.error.set(this.i18n.t("Metadata.RecoveryReadOnly"));
        operation.finish();
        return;
      }
      const result = metadataUpdateOutcome(pending, latest, this.template);
      if (
        result === "unresolved" ||
        (access && result !== "unchanged") ||
        (pending.purpose === "acknowledgement" && result !== "saved")
      ) {
        this.error.set(this.i18n.t("Metadata.RecoveryUnresolved"));
        operation.finish();
        return;
      }
      // Acknowledge only after the values match. CEE binds minted IDs to the original submitted
      // objects, retaining later edits, moves and deletions. A form restored after the save that no
      // longer holds what it submitted refuses them. The save stands, and the form needs a reload.
      let identityRecovery = false;
      let acknowledged: CeeJsonObject | undefined;
      if (result === "saved" && pending.snapshot.needsElementIds)
        try {
          acknowledged = pending.snapshot.acknowledge(latest.data);
        } catch {
          identityRecovery = true;
        }
      if (result === "saved") {
        this.baseline = metadataKey(acknowledged ?? pending.snapshot.metadata);
        this.acknowledgeName(
          pending.typedName,
          String(
            latest.data["schema:name"] ??
              pending.submitted["schema:name"] ??
              pending.typedName,
          ),
        );
        this.saved = latest.data;
        this.etag = latest.etag;
        this.savedHere = true;
      }
      this.state.reloadRequired.set(identityRecovery);
      this.state.clearServer();
      this.pendingUpdate = undefined;
      this.canCheckSave.set(false);
      this.canRecheckAccess.set(false);
      this.changed();
      if (identityRecovery) {
        this.error.set(this.i18n.t("Metadata.SavedIdentityUnavailable"));
        this.notices.show(
          this.i18n.t(
            this.dirty()
              ? "Metadata.SavedWithChanges"
              : "Metadata.SaveConfirmed",
          ),
        );
        operation.finish();
        return;
      }
      this.error.set("");
      this.notices.show(
        this.i18n.t(
          access
            ? "Metadata.AccessRestored"
            : result === "saved"
              ? "Metadata.SaveConfirmed"
              : "Metadata.SaveUnchanged",
        ),
      );
      operation.finish();
    } catch (error) {
      if (!operation.current()) return;
      operation.fail(error);
      // An access recheck already offers Sign in again.
      this.checkRefused.set(
        !access && error instanceof HttpError && error.status === 401,
      );
      this.error.set(
        this.i18n.t(
          access
            ? "Metadata.AccessUnavailable"
            : "Metadata.RecoveryUnavailable",
        ),
      );
    } finally {
      if (operation.current()) {
        this.checkingSave.set(false);
        this.scheduleRestoreFocus(held);
      }
    }
  }
  async mayLeave() {
    if (this.updatingAddress) return true;
    if (!this.alive || this.saving()) return false;
    this.saveWaiting.set(false);
    this.saveWaitingKey = "";
    if (!this.dirty()) return true;
    const decision = this.state.checkpoint();
    const draft = this.draftKey();
    return (
      (await this.confirmation.confirm(
        this.i18n.t("Metadata.DiscardChanges"),
      )) &&
      decision() &&
      !this.saving() &&
      draft === this.draftKey()
    );
  }
  back() {
    if (!this.saving()) void this.router.navigateByUrl(this.returnTo);
  }
  @HostListener("window:focus")
  @HostListener("document:visibilitychange")
  onTabReturn() {
    if (
      !this.alive ||
      this.loading() ||
      this.saving() ||
      this.checkingSave() ||
      (typeof document !== "undefined" && document.visibilityState === "hidden")
    )
      return;
    const now = Date.now();
    if (now - this.lastAutoRecheck < 2000) return;
    if (this.openingAccessRefused && this.canRecheckOpeningAccess) {
      this.lastAutoRecheck = now;
      void this.recheckOpeningAccess();
    } else if (this.canRecheckAccess() || this.checkRefused()) {
      this.lastAutoRecheck = now;
      void this.checkSaveStatus();
    }
  }
  @HostListener("window:beforeunload", ["$event"]) beforeUnload(
    event: BeforeUnloadEvent,
  ) {
    if (this.dirty() || this.saving()) {
      event.preventDefault();
      event.returnValue = "";
    }
  }
  ngOnDestroy() {
    this.alive = false;
    this.routeSubscription?.unsubscribe();
    this.notices.cancel();
    this.revealNotices.cancel();
    this.saveWaiting.set(false);
    this.saveWaitingKey = "";
    this.state.dispose();
    this.detachEditorListeners(this.editor?.nativeElement);
  }
}
