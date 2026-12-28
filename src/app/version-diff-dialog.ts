import {
  AfterViewInit,
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  Injector,
  OnDestroy,
  OnInit,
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
import { Resource, resourceIcon, statusText, title } from "./resource";
import { resourcePathId, resourceSelector } from "./resource-address";
import { ServerLanguage, serverLanguage } from "./server-text";
import { StatusRegion } from "./status-region";
import { TabList } from "./tab-list";
import { Tooltip } from "./tooltip";

/** A term that one version of a value constraint admits and the other does not, or that became obsolete. */
export interface DiffTermMember {
  iri: string;
  code?: string | null;
  display?: string | null;
  system?: string | null;
  version?: string | null;
  inactive: boolean;
}
/** A term both versions admit under different labels. */
export interface DiffLabelChange {
  iri: string;
  code?: string | null;
  system?: string | null;
  beforeDisplay?: string | null;
  afterDisplay?: string | null;
}
/** The resource server's comparison of the terms two versions of a value constraint admit. */
export interface ValueConstraintDiff {
  status: "complete" | "unavailable";
  beforeTotal: number;
  afterTotal: number;
  sharedCount: number;
  totalCapped: boolean;
  truncated: boolean;
  addedCount: number;
  removedCount: number;
  newlyObsoleteCount: number;
  labelsChangedCount: number;
  pathsChangedCount: number;
  metadataChangedCount: number;
  added: DiffTermMember[];
  removed: DiffTermMember[];
  newlyObsolete: DiffTermMember[];
  labelsChanged: DiffLabelChange[];
  pathsChanged: string[];
  metadataChanged: Record<string, unknown>[];
  diagnostics: string[];
}

/**
 * The parts of a comparison the dialog lists. Changes to hierarchy paths are left out: a term
 * reached by a new route is noise to a person reviewing a release, so they stay in the API.
 */
export const diffSections = [
  { id: "added", key: "VersionDiff.Added" },
  { id: "removed", key: "VersionDiff.Removed" },
  { id: "newlyObsolete", key: "VersionDiff.NewlyObsolete" },
  { id: "labelsChanged", key: "VersionDiff.LabelsChanged" },
] as const;
export type DiffSection = (typeof diffSections)[number]["id"];
const sectionCounts = {
  added: "addedCount",
  removed: "removedCount",
  newlyObsolete: "newlyObsoleteCount",
  labelsChanged: "labelsChangedCount",
} as const satisfies Record<DiffSection, keyof ValueConstraintDiff>;

const counts = [
  "beforeTotal",
  "afterTotal",
  "sharedCount",
  "addedCount",
  "removedCount",
  "newlyObsoleteCount",
  "labelsChangedCount",
  "pathsChangedCount",
  "metadataChangedCount",
] as const;
const optionalText = (value: unknown) => value == null || typeof value === "string";
const isRecord = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === "object" && !Array.isArray(value);
const validMember = (value: unknown) =>
  isRecord(value) &&
  typeof value["iri"] === "string" &&
  typeof value["inactive"] === "boolean" &&
  ["code", "display", "system", "version"].every((key) => optionalText(value[key]));
const validLabelChange = (value: unknown) =>
  isRecord(value) &&
  typeof value["iri"] === "string" &&
  ["code", "system", "beforeDisplay", "afterDisplay"].every((key) => optionalText(value[key]));
const listOf = (value: unknown, valid: (item: unknown) => boolean) =>
  Array.isArray(value) && value.every(valid);

/** Reject a reply that is not a comparison, so a malformed one is reported rather than drawn. */
export function validDiff(value: unknown): value is ValueConstraintDiff {
  return (
    isRecord(value) &&
    (value["status"] === "complete" || value["status"] === "unavailable") &&
    counts.every((key) => Number.isSafeInteger(value[key]) && (value[key] as number) >= 0) &&
    typeof value["totalCapped"] === "boolean" &&
    typeof value["truncated"] === "boolean" &&
    listOf(value["added"], validMember) &&
    listOf(value["removed"], validMember) &&
    listOf(value["newlyObsolete"], validMember) &&
    listOf(value["labelsChanged"], validLabelChange) &&
    listOf(value["pathsChanged"], (item) => typeof item === "string") &&
    listOf(value["metadataChanged"], isRecord) &&
    listOf(value["diagnostics"], (item) => typeof item === "string")
  );
}

/** The request comparing version `after` of a value constraint with version `before`. */
export function diffPath(after: string, before: string, lang?: string): string {
  const base =
    "/value-constraints/" +
    encodeURIComponent(resourcePathId(after)) +
    "/diff?against=" +
    encodeURIComponent(resourceSelector(before));
  const trimmed = lang?.trim();
  return trimmed ? `${base}&lang=${encodeURIComponent(trimmed)}` : base;
}

const readable = (v: Resource) => v.activeUserCanRead !== false;

/** The versions `r` can be compared with: every other version the user may read, newest first. */
export function comparableVersions(r: Resource): Resource[] {
  return (r.versions ?? []).filter((v) => v["@id"] !== r["@id"] && readable(v));
}

/**
 * The version a comparison starts with: the closest older one the user may read, so the dialog
 * opens on what this version changed. The first version has none, and starts with the closest
 * newer one instead.
 */
export function defaultComparison(r: Resource): Resource | undefined {
  const versions = r.versions ?? [];
  const here = versions.findIndex((v) => v["@id"] === r["@id"]);
  if (here < 0) return comparableVersions(r)[0];
  return (
    versions.slice(here + 1).find(readable) ??
    versions.slice(0, here).reverse().find(readable)
  );
}

/**
 * Order two versions as a release does, older first, whichever one the person chose. The history
 * lists versions newest first, so the one listed later is the older. The comparison then lists the
 * terms the newer version added rather than those it would remove by going back.
 */
export function comparisonOrder(
  r: Resource,
  other: Resource,
): { before: Resource; after: Resource } {
  const versions = r.versions ?? [];
  const here = versions.findIndex((v) => v["@id"] === r["@id"]);
  const there = versions.findIndex((v) => v["@id"] === other["@id"]);
  return here >= 0 && there >= 0 && there < here
    ? { before: r, after: other }
    : { before: other, after: r };
}

/**
 * Compare two versions of a coded value constraint: the terms the newer one admits that the older
 * one did not, those it no longer admits, those that became obsolete and those whose label changed.
 * The dialog opens on the version before this one, and any other version the user may read can be
 * chosen instead.
 */
@Component({
  selector: "cedar-version-diff-dialog",
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    DialogKeyboard,
    Icon,
    ServerLanguage,
    StatusRegion,
    TabList,
    Tooltip,
    TranslatePipe,
  ],
  templateUrl: "./version-diff-dialog.html",
  styleUrl: "./version-diff-dialog.scss",
})
export class VersionDiffDialog implements OnInit, AfterViewInit, OnDestroy {
  private readonly api = inject(Backend);
  protected readonly i18n = inject(I18n);
  private readonly injector = inject(Injector);
  /** The version the dialog was opened from, with the version history its report carries. */
  readonly resource = input.required<Resource>();
  readonly closed = output<void>();
  private readonly dialog = viewChild<ElementRef<HTMLDialogElement>>("dialog");
  /** The control that opened the dialog, which takes focus back when it closes. */
  private readonly opener =
    document.activeElement instanceof HTMLElement ? document.activeElement : null;
  private controller?: AbortController;
  readonly sections = diffSections;
  readonly serverLanguage = serverLanguage;
  readonly resourceIcon = resourceIcon;
  readonly title = (r: Resource) => title(r, this.i18n.t("Common.Untitled"));
  readonly options = computed(() => comparableVersions(this.resource()));
  readonly againstId = signal("");
  readonly against = computed(() =>
    this.options().find((v) => v["@id"] === this.againstId()),
  );
  readonly order = computed(() => {
    const other = this.against();
    return other ? comparisonOrder(this.resource(), other) : null;
  });
  readonly loading = signal(false);
  readonly error = signal("");
  /** Whether the server refused the comparison because the value constraint admits no coded terms. */
  readonly uncoded = signal(false);
  readonly diff = signal<ValueConstraintDiff | null>(null);
  readonly tab = signal<DiffSection>("added");
  /** Whether no term was added, removed, made obsolete or relabelled. */
  readonly unchanged = computed(() => {
    const d = this.diff();
    return (
      !!d &&
      !d.addedCount &&
      !d.removedCount &&
      !d.newlyObsoleteCount &&
      !d.labelsChangedCount
    );
  });
  /** How many items the comparison lists at most in one section, when it lists fewer than it counts. */
  readonly shown = computed(() => {
    const d = this.diff();
    return d
      ? Math.max(d.added.length, d.removed.length, d.newlyObsolete.length, d.labelsChanged.length)
      : 0;
  });

  ngOnInit() {
    this.againstId.set(defaultComparison(this.resource())?.["@id"] ?? "");
    void this.load();
  }
  ngAfterViewInit() {
    this.dialog()?.nativeElement.showModal();
  }
  ngOnDestroy() {
    this.controller?.abort();
    const dialog = this.dialog()?.nativeElement;
    if (dialog?.open) dialog.close?.();
    if (this.opener?.isConnected) this.opener.focus();
  }
  close() {
    this.closed.emit();
  }
  selectTab(id: DiffSection, panel: HTMLElement) {
    this.tab.set(id);
    panel.scrollTop = 0;
  }
  choose(id: string) {
    if (id === this.againstId()) return;
    this.againstId.set(id);
    void this.load();
  }
  versionNumber(v: Resource): string {
    return v["pav:version"] || this.i18n.t("Dashboard.Unversioned");
  }
  /** A version as the chooser names it: its number and its publication status. */
  versionLabel(v: Resource): string {
    const status = statusText(v, this.i18n);
    return status === "—" ? this.versionNumber(v) : `${this.versionNumber(v)} · ${status}`;
  }
  number(value: number): string {
    return value.toLocaleString(this.i18n.locale(undefined));
  }
  /** The summary counts, in the order a reviewer reads them: the totals, then what changed. */
  summary(d: ValueConstraintDiff): { key: string; value: number }[] {
    return [
      { key: "VersionDiff.BeforeTotal", value: d.beforeTotal },
      { key: "VersionDiff.AfterTotal", value: d.afterTotal },
      { key: "VersionDiff.Shared", value: d.sharedCount },
      { key: "VersionDiff.Added", value: d.addedCount },
      { key: "VersionDiff.Removed", value: d.removedCount },
      { key: "VersionDiff.NewlyObsolete", value: d.newlyObsoleteCount },
      { key: "VersionDiff.LabelsChanged", value: d.labelsChangedCount },
    ];
  }
  count(d: ValueConstraintDiff, section: DiffSection): number {
    return d[sectionCounts[section]];
  }
  members(d: ValueConstraintDiff, section: DiffSection): DiffTermMember[] {
    return section === "labelsChanged" ? [] : d[section];
  }
  async load() {
    const r = this.resource();
    const order = this.order();
    this.controller?.abort();
    this.error.set("");
    this.uncoded.set(false);
    this.diff.set(null);
    if (!order) {
      this.loading.set(false);
      return;
    }
    const controller = (this.controller = new AbortController());
    const refocus = focusTakenFrom(this.dialog()?.nativeElement, this.injector);
    this.loading.set(true);
    try {
      const { data } = await this.api.request<unknown>(
        diffPath(order.after["@id"], order.before["@id"], this.i18n.language),
        "GET",
        undefined,
        undefined,
        controller.signal,
      );
      if (controller !== this.controller || r !== this.resource()) return;
      if (!validDiff(data)) {
        this.error.set(this.i18n.t("Errors.UnreadableResponse"));
        return;
      }
      this.diff.set(data);
      // Open the first section with something in it.
      this.tab.set(this.sections.find((s) => this.count(data, s.id) > 0)?.id ?? "added");
    } catch (e) {
      if (controller !== this.controller || controller.signal.aborted) return;
      // The server refuses a comparison of a value constraint whose values are not coded terms.
      if (e instanceof HttpError && e.status === 400) this.uncoded.set(true);
      else this.error.set(failureText(e, this.i18n));
    } finally {
      if (controller === this.controller) {
        this.loading.set(false);
        refocus();
      }
    }
  }
}
