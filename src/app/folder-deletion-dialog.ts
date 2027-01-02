import { RevisionCoordinator } from "./revision-coordinator";
import { record } from "./access-validation";
import { parseDeletionOutcome, parseDeletionPlan } from "./deletion-validation";
import {
  DeletionRoot,
  SelectionInventoryError,
  SelectionDeletion,
  SelectionPlan,
  emptyCounts,
} from "./selection-deletion";
import {
  refusedByBindingInUse,
  refusedByFeatureSwitch,
  uncertainWrite,
} from "./write-failure";
import { Tooltip } from "./tooltip";
import { resourceTypes } from "./listing-filters";
import {
  AfterViewInit,
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  EventEmitter,
  Injector,
  Input,
  OnDestroy,
  Output,
  ViewChild,
  computed,
  inject,
  signal,
} from "@angular/core";
import { focusTakenFrom } from "./focus-return";
import { TranslatePipe } from "@ngx-translate/core";
import { Backend, HttpError } from "./backend.service";
import { DialogKeyboard } from "./dialog-keyboard";
import { Icon } from "./icon";
import { I18n } from "./i18n";
import {
  Resource,
  ResourceType,
  resourceIcon,
  resourceLink,
  title,
} from "./resource";
import { ServerLanguage } from "./server-text";
import { StatusRegion } from "./status-region";
export interface OutsideInstance {
  id: string;
  name: string;
  parentId: string | null;
  parentName: string | null;
}
export interface DeletionItem {
  id: string | null;
  name: string | null;
  type: ResourceType;
  parentId: string | null;
  depth: number;
  deletable: boolean;
  protectedFolder: boolean;
  instancesInside: number;
  instancesOutside: number;
  instancesOutsideRestricted?: number;
  accessibleOutsideInstances?: OutsideInstance[];
}
export interface DeletionPlan {
  token: string;
  allowed: boolean;
  counts: Record<ResourceType, number>;
  items: DeletionItem[];
  restrictedItems: number;
  protectedFolders: number;
  templatesWithInstances: number;
  templatesWithOutsideInstances: number;
  instancesOutside: number;
  instancesOutsideRestricted?: number;
}
/** The identifiers of the items a deletion plan deletes. */
function itemIds(plan: DeletionPlan) {
  return plan.items.flatMap((item) => (item.id ? [item.id] : []));
}
export interface DeletionOutcome {
  status: "completed" | "changed" | "blocked" | "stopped";
  deleted: Record<ResourceType, number>;
  remaining: number;
  code?: string;
}
@Component({
  selector: "cedar-folder-deletion-dialog",
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: "resource-list" },
  imports: [Tooltip, DialogKeyboard, Icon, TranslatePipe, ServerLanguage, StatusRegion],
  templateUrl: "./folder-deletion-dialog.html",
  styles: [
    `
      @use "@org.metadatacenter/cedar-design-tokens/patterns";
      dialog {
        @include patterns.viewport-fit(48rem);
      }
      dialog.simple-confirmation {
        width: fit-content;
        @include patterns.viewport-fit($property: max-width);
      }
      footer {
        flex-wrap: wrap;
      }
      header,
      footer {
        flex: none;
      }
      .deletion-body {
        overflow: auto;
        min-height: 0;
      }
      .deletion-body > * {
        flex: none;
      }
      .deletion-inventory {
        max-height: 40vh;
        overflow: auto;
        margin-top: var(--cedar-space-3);
      }
      .deletion-counts {
        list-style: none;
        padding: 0;
        display: grid;
        gap: var(--cedar-space-1);
      }
      table {
        width: 100%;
        border-collapse: collapse;
        table-layout: auto;
      }
      th,
      td {
        width: auto;
        white-space: normal;
        text-align: left;
        overflow-wrap: anywhere;
      }
      th {
        padding: var(--cedar-space-2) var(--cedar-space-3);
        overflow-wrap: normal;
      }
      .inventory-name {
        display: flex;
        align-items: flex-start;
        gap: var(--cedar-space-2);
      }
      .inventory-name > span {
        min-width: 0;
      }
      .inventory-name cedar-icon {
        flex: none;
      }
      .resource-dialog-resource cedar-icon,
      .inventory-name cedar-icon {
        color: var(--cedar-color-primary);
      }
      td:nth-child(2) {
        white-space: nowrap;
      }
      summary {
        cursor: pointer;
        color: var(--cedar-color-primary);
      }
      .outside-instances-details {
        border: 1px solid var(--cedar-border-rule);
        border-radius: var(--cedar-radius);
        padding: var(--cedar-space-2) var(--cedar-space-3);
      }
      .outside-instances-list {
        max-height: 30vh;
        overflow: auto;
        margin-top: var(--cedar-space-2);
        display: grid;
        gap: var(--cedar-space-2);
      }
      .outside-instance-group-title {
        display: flex;
        flex-wrap: wrap;
        align-items: center;
        gap: var(--cedar-space-2);
        font-weight: var(--cedar-font-weight-medium);
        margin: 0 0 var(--cedar-space-1) 0;
      }
      .outside-instance-group-title > :not(cedar-icon),
      .outside-instance-entry > :not(cedar-icon) {
        min-width: 0;
        overflow-wrap: anywhere;
      }
      .outside-instance-group-title cedar-icon,
      .outside-instance-entry cedar-icon {
        flex: none;
        color: var(--cedar-color-primary);
      }
      .outside-instance-items {
        list-style: none;
        padding: 0;
        margin: 0;
        display: grid;
        gap: var(--cedar-space-1);
      }
      .outside-instance-entry {
        display: flex;
        align-items: baseline;
        flex-wrap: wrap;
        gap: var(--cedar-space-1);
      }
      .outside-instance-folder,
      .outside-instances-note {
        color: var(--cedar-text-muted);
        font-size: var(--cedar-font-size-small);
        margin: var(--cedar-space-1) 0 0 0;
      }
      /* A window too short for a fixed header, footer and a useful body between them scrolls all
         three together (such as 400% zoom). The block layout drops the stack's gap, so the footer
         keeps it as a margin, and a focused action's ring stays clear of the text above it. */
      @media (max-height: 360px) {
        dialog[open] {
          display: block;
          overflow-y: auto;
        }
        footer {
          margin-block-start: var(--cedar-space-3);
        }
        .deletion-body,
        .deletion-inventory,
        .outside-instances-list {
          overflow: visible;
          max-height: none;
        }
      }
    `,
  ],
})
export class FolderDeletionDialog implements AfterViewInit, OnDestroy {
  readonly resourceTypes = resourceTypes;
  readonly resourceIcon = resourceIcon;
  readonly artifactTypes = resourceTypes.filter(
    (type) => type.value !== "folder",
  );
  private readonly _resource = signal<Resource>(undefined!);
  private readonly _resources = signal<Resource[]>([]);
  @Input()
  set resource(value: Resource) {
    if (this._resource() !== value) this.clearPlan();
    this._resource.set(value);
  }
  get resource(): Resource {
    return this._resource();
  }
  @Input()
  set resources(value: Resource[]) {
    if (this._resources() !== value) this.clearPlan();
    this._resources.set(value);
  }
  get resources(): Resource[] {
    return this._resources();
  }
  private readonly selectionDeletion = inject(SelectionDeletion);
  private prepared: SelectionPlan | null = null;
  private completedIds = new Set<string>();
  private readonly completedRootCount = signal(0);
  readonly confirmedCounts = signal(emptyCounts());
  readonly inventoryOpen = signal(false);
  private readonly selectedFolderCountSignal = computed(
    () => this._resources().filter((r) => r.resourceType === "folder").length,
  );
  private readonly selectedNameList = computed(() => {
    this.i18n.version();
    const untitled = this.i18n.t("Common.Untitled");
    return this._resources().map((r) => ({
      resource: r,
      name: title(r, untitled),
    }));
  });
  readonly inventoryRows = computed(() => {
    this.i18n.version();
    const plan = this.plan();
    if (!plan) return [];
    return plan.items.map((item) => ({
      item,
      name: this.itemName(item),
      parent: this.parent(item),
      check: this.check(item),
    }));
  });
  readonly outsideInstanceGroups = computed(() => {
    this.i18n.version();
    const plan = this.plan();
    if (!plan) return [];
    const untitled = this.i18n.t("Common.Untitled");
    const rootLabel = this.i18n.t("Common.All");
    return plan.items
      .filter((item) => item.instancesOutside > 0)
      .map((item) => {
        const restricted = item.instancesOutsideRestricted ?? 0;
        const accessibleTotal = Math.max(0, item.instancesOutside - restricted);
        const instances = (item.accessibleOutsideInstances ?? []).map((inst) => ({
          id: inst.id,
          name: inst.name || untitled,
          href: this.outsideInstanceHref(inst.id),
          parentName:
            inst.parentId === null
              ? null
              : inst.parentName === "/"
                ? rootLabel
                : inst.parentName || untitled,
          folderHref: inst.parentId ? this.outsideFolderHref(inst.parentId) : null,
        }));
        return {
          key: item.id ?? `${item.type}-${item.depth}-${item.instancesOutside}`,
          templateName: this.itemName(item),
          templateHref: item.id ? this.outsideTemplateHref(item.id) : "",
          templateParentName: this.parent(item) || null,
          total: item.instancesOutside,
          restricted,
          accessibleTotal,
          instances,
          truncated: accessibleTotal > instances.length,
        };
      });
  });
  get bulk() {
    return this._resources().length > 0;
  }
  get selectedFolderCount() {
    return this.selectedFolderCountSignal();
  }
  get simpleConfirmation() {
    return this.bulk && this.selectedFolderCount === 0;
  }
  get simpleCount() {
    return this.plan()
      ? this.totalCount()
      : Math.max(0, this._resources().length - this.completedRootCount());
  }
  get selectedNames() {
    return this.selectedNameList();
  }
  readonly totalCount = computed(() =>
    Object.values(this.plan()?.counts ?? {}).reduce((n, count) => n + count, 0),
  );
  @Output() closed = new EventEmitter<void>();
  /** Emits the identifiers of everything deleted, the contents of deleted folders included. */
  @Output() saved = new EventEmitter<string[]>();
  /** Emits the identifiers of what a stopped or failed deletion is known to have deleted. */
  @Output() changed = new EventEmitter<string[]>();
  @ViewChild("dialog", { static: true }) dialog!: ElementRef<HTMLDialogElement>;
  private readonly api = inject(Backend);
  protected readonly i18n = inject(I18n);
  private readonly injector = inject(Injector);
  readonly plan = signal<DeletionPlan | null>(null);
  readonly subfolderCount = computed(() =>
    Math.max(0, (this.plan()?.counts.folder ?? 0) - 1),
  );
  private readonly itemsById = computed(
    () =>
      new Map(
        this.plan()
          ?.items.filter((item) => item.id !== null)
          .map((item) => [item.id, item]) ?? [],
      ),
  );
  readonly outcome = signal<DeletionOutcome | null>(null);
  readonly busy = signal(false);
  readonly deleting = signal(false);
  readonly error = signal("");
  readonly coordinator = new RevisionCoordinator();
  private readonly consumed = new WeakSet<DeletionPlan>();
  private preparedContext = "";
  private progressContext = "";
  private get context() {
    return JSON.stringify(
      (this.bulk ? this.resources : [this.resource]).map((r) => [
        r["@id"],
        r.resourceType,
      ]),
    );
  }
  private readonly returnFocus = document.activeElement as HTMLElement | null;
  get name() {
    return title(this.resource, this.i18n.t("Common.Untitled"));
  }
  private get path() {
    return this.api.path(this.resource) + "/deletion";
  }
  ngAfterViewInit() {
    this.dialog.nativeElement.showModal();
    void this.load();
  }
  ngOnDestroy() {
    this.coordinator.dispose();
    this.dialog.nativeElement.close();
    if (this.returnFocus?.isConnected) this.returnFocus.focus();
  }
  close() {
    if (!this.deleting()) this.closed.emit();
  }
  private clearPlan() {
    this.inventoryOpen.set(false);
    this.plan.set(null);
  }
  async load() {
    if (this.busy()) return;
    const operation = this.coordinator.read();
    if (!operation) return;
    const context = this.context;
    if (this.progressContext !== context) {
      this.progressContext = context;
      this.confirmedCounts.set(emptyCounts());
      this.completedIds.clear();
      this.completedRootCount.set(0);
      this.outcome.set(null);
    }
    this.preparedContext = "";
    const refocus = this.focusTaken();
    this.busy.set(true);
    this.error.set("");
    this.clearPlan();
    try {
      if (this.bulk) {
        this.prepared = null;
        const prepared = await this.selectionDeletion.prepare(
          this.resources.filter((r) => !this.completedIds.has(r["@id"])),
          operation.signal,
        );
        if (operation.current() && context === this.context) {
          this.preparedContext = context;
          this.prepared = prepared;
          this.plan.set(prepared.inventory);
          operation.finish();
        }
        return;
      }
      const response = await this.api.request<unknown>(
        this.path,
        "GET",
        undefined,
        undefined,
        operation.signal,
      );
      if (!operation.current() || context !== this.context) return;
      const parsed = parseDeletionPlan(response.data, this.resource["@id"]);
      if (!parsed)
        throw new Error(this.i18n.t("FolderDeletion.InventoryUnavailable"));
      this.preparedContext = context;
      this.plan.set(parsed);
      operation.finish();
    } catch (e) {
      if (operation.current() && context === this.context) {
        operation.fail(e);
        this.error.set(
          e instanceof SelectionInventoryError
            ? title(e.resource, this.i18n.t("Common.Untitled")) +
                ": " +
                this.errorMessage(e.failure, false)
            : this.bulk
              ? this.selectionText(
                  "SelectionDeletion.ItemsUnavailable",
                  "SelectionDeletion.InventoryUnavailable",
                )
              : this.errorMessage(e, false),
        );
      }
    } finally {
      if (operation.current()) {
        // Items that changed during the check make its answer one about the old items. The check
        // ends without an answer, so that a deletion can start again, and the new items are checked.
        const changed = context !== this.context;
        if (changed) operation.finish();
        this.busy.set(false);
        refocus();
        if (changed) void this.load();
      }
    }
  }
  /** Note focus that checking or deleting takes, to return it when they end. */
  private focusTaken() {
    return focusTakenFrom(this.dialog?.nativeElement, this.injector);
  }
  async confirm() {
    const plan = this.plan();
    if (
      this.busy() ||
      !this.coordinator.active ||
      !plan?.allowed ||
      this.consumed.has(plan)
    )
      return;
    if (this.preparedContext && this.preparedContext !== this.context) {
      this.clearPlan();
      this.error.set(
        this.selectionText(
          "SelectionDeletion.ItemsUnavailable",
          "SelectionDeletion.InventoryUnavailable",
        ),
      );
      return;
    }
    if (this.bulk) {
      await this.confirmSelection();
      return;
    }
    const checked = parseDeletionPlan(plan, this.resource["@id"]);
    if (!checked) {
      this.clearPlan();
      this.error.set(this.i18n.t("FolderDeletion.InventoryUnavailable"));
      return;
    }
    const operation = this.coordinator.write();
    if (!operation) return;
    this.consumed.add(plan);
    const refocus = this.focusTaken();
    this.busy.set(true);
    this.deleting.set(true);
    this.error.set("");
    try {
      const response = await this.api.request<unknown>(
        this.path,
        "POST",
        { token: checked.token },
      );
      if (!operation.current()) return;
      const outcome = parseDeletionOutcome(response.data, checked);
      if (!outcome)
        throw new Error(this.i18n.t("FolderDeletion.Uncertain"));
      operation.finish();
      if (outcome.status === "completed") {
        // Close before notifying the parent: success must never render the stopped outcome.
        this.dialog.nativeElement.close();
        this.saved.emit([this.resource["@id"], ...itemIds(checked)]);
        return;
      }
      this.clearPlan();
      const counts = { ...this.confirmedCounts() };
      for (const type of this.resourceTypes)
        counts[type.value] += outcome.deleted[type.value];
      this.confirmedCounts.set(counts);
      this.outcome.set({ ...outcome, deleted: counts });
      // Some of the plan's items may be gone. Un-cutting one that survived is harmless, and a cut
      // item that was deleted must not stay cut.
      this.changed.emit([this.resource["@id"], ...itemIds(checked)]);
    } catch (e) {
      if (!operation.current()) return;
      operation.fail(e);
      // A timeout may have followed a successful delete. Never repeat the confirmed request;
      // refresh the listing and require a new inventory and an explicit new confirmation.
      this.clearPlan();
      this.error.set(this.errorMessage(e, true));
      this.changed.emit([this.resource["@id"], ...itemIds(plan)]);
    } finally {
      if (operation.current()) {
        this.busy.set(false);
        this.deleting.set(false);
        refocus();
      }
    }
  }
  private async confirmSelection() {
    if (!this.prepared) return;
    const operation = this.coordinator.write();
    if (!operation) return;
    const prepared = this.prepared;
    this.prepared = null; // Each confirmation is consumed once, even if the response is lost.
    const refocus = this.focusTaken();
    this.busy.set(true);
    this.deleting.set(true);
    this.error.set("");
    this.outcome.set(null);
    let attempted: DeletionRoot | undefined;
    try {
      for (const root of prepared.roots) {
        attempted = root;
        const result = await this.selectionDeletion.execute(root);
        if (!operation.current()) return;
        const counts = { ...this.confirmedCounts() };
        for (const type of this.resourceTypes)
          counts[type.value] += result.deleted[type.value];
        this.confirmedCounts.set(counts);
        if (result.status !== "completed") {
          this.clearPlan();
          this.outcome.set({ ...result, deleted: counts });
          operation.finish();
          this.changed.emit([
            ...this.completedIds,
            root.resource["@id"],
            ...(root.plan ? itemIds(root.plan) : []),
          ]);
          return;
        }
        this.completedIds.add(root.resource["@id"]);
        this.completedRootCount.update((n) => n + 1);
        if (root.plan) itemIds(root.plan).forEach((id) => this.completedIds.add(id));
      }
      operation.finish();
      this.dialog.nativeElement.close();
      this.saved.emit([...this.completedIds]);
    } catch (e) {
      if (operation.current()) {
        operation.fail(e);
        this.clearPlan();
        // A refusal deleted nothing of the item it refused, so it says why that item was refused.
        // Only an unknown outcome may have deleted items that the counts do not show.
        const refused =
          e instanceof HttpError && !uncertainWrite(e) && attempted
            ? this.refusal(attempted.resource, e)
            : "";
        this.error.set(
          refused ||
            this.selectionText("SelectionDeletion.ItemsUncertain", "SelectionDeletion.Uncertain"),
        );
        const counts = this.confirmedCounts();
        if (!refused || Object.values(counts).some((count) => count > 0))
          this.outcome.set({ status: "stopped", deleted: counts, remaining: 0 });
        this.changed.emit(
          !refused && attempted
            ? [
                ...this.completedIds,
                attempted.resource["@id"],
                ...(attempted.plan ? itemIds(attempted.plan) : []),
              ]
            : [...this.completedIds],
        );
      }
    } finally {
      if (operation.current()) {
        this.busy.set(false);
        this.deleting.set(false);
        refocus();
      }
    }
  }
  private readonly reasonKeys = new Map(
    Object.entries({
      FOLDER_DELETE_NOT_OWNER: "NotOwner",
      FOLDER_DELETE_CHANGED: "Changed",
      FOLDER_DELETE_BLOCKED: "Refused",
      FOLDER_DELETE_STOPPED: "Stopped",
      FOLDER_DELETE_ITEM_CHANGED: "ItemChanged",
      FOLDER_DELETE_FOLDER_CHANGED: "FolderChanged",
      FOLDER_DELETE_CLEANUP_PENDING: "CleanupPending",
      FOLDER_DELETE_ARTIFACT_REFUSED: "ArtifactRefused",
      FOLDER_DELETE_COMPLETED: "Completed",
    }),
  );
  /**
   * Why a deletion stopped, when the server's answer gives a reason. The alert above it already says
   * that the deletion stopped, so an answer with no reason, or with one this dialog does not know,
   * adds nothing.
   */
  outcomeMessage(outcome: DeletionOutcome) {
    const key = this.reasonKeys.get(outcome.code ?? "");
    return key && key !== "Stopped" ? this.i18n.t("FolderDeletion." + key) : "";
  }
  /**
   * What a selection's deletion says of the item the server refused. A folder's refusal says why, in
   * the words of the folder deletion. Any other item is deleted by its revision, so its refusal means
   * the item changed, or the session ended.
   */
  private refusal(resource: Resource, error: HttpError) {
    const reason =
      resource.resourceType === "folder"
        ? this.errorMessage(error, true)
        : (refusedByFeatureSwitch(error) || refusedByBindingInUse(error)) &&
            error.message
          ? error.message
          : error.status === 401
            ? this.i18n.t("FolderDeletion.SessionExpired")
            : this.selectionText(
                "SelectionDeletion.ItemChanged",
                "FolderDeletion.ItemChanged",
              );
    return title(resource, this.i18n.t("Common.Untitled")) + ": " + reason;
  }
  /**
   * What a selection's check or deletion says when it fails. A selection of items alone has no
   * inventory to refresh, so its own words point to Check again instead.
   */
  private selectionText(items: string, inventory: string) {
    return this.i18n.t(this.simpleConfirmation ? items : inventory);
  }
  private errorMessage(error: unknown, deleting: boolean) {
    if (
      error instanceof HttpError &&
      (refusedByFeatureSwitch(error) || refusedByBindingInUse(error)) &&
      error.message
    ) {
      return error.message;
    }
    const key =
      (error instanceof HttpError && this.refusalKey(error, deleting)) ||
      (deleting ? "Uncertain" : "InventoryUnavailable");
    // Refusals are translated here; raw server/browser errors never become dialog text.
    return this.i18n.t("FolderDeletion." + key);
  }
  /**
   * What a refusal says. A refused confirmation carries its outcome, whose code says why. Otherwise its
   * status and error key identify it. A home or system folder is refused with 400 and a caller who is
   * not the owner with 403, both under the key folderCanNotBeDeleted. A conflict without an outcome
   * means that the inventory could not be completed. A confirmation repeats the inventory before it
   * deletes anything, so it can be refused this way too, having deleted nothing.
   */
  private refusalKey(error: HttpError, deleting: boolean): string | undefined {
    const outcome = error.objects["outcome"];
    if (record(outcome) && typeof outcome.code === "string") {
      const reason = this.reasonKeys.get(outcome.code);
      if (reason) return reason;
    }
    if (error.status === 409 && !record(outcome)) return "InventoryUnavailable";
    if (error.code === "folderCanNotBeDeleted" && error.status === 400)
      return "ProtectedRoot";
    if (error.code === "folderCanNotBeDeleted" && error.status === 403)
      return "NotOwner";
    return (
      {
        400: "Changed",
        401: "SessionExpired",
        403: "AccessDenied",
        404: "Missing",
        409: deleting ? "Changed" : "InventoryUnavailable",
        412: "Changed",
      } as Record<number, string>
    )[error.status];
  }
  outsideBlockerMessage(inventory: DeletionPlan) {
    const total = inventory.instancesOutside;
    const restricted = inventory.instancesOutsideRestricted ?? 0;
    const prefix = this.simpleConfirmation
      ? "SelectionDeletion.ItemReferences"
      : this.bulk
        ? "SelectionDeletion.References"
        : "FolderDeletion.Outside";
    const params = {
      templates: inventory.templatesWithOutsideInstances,
      instances: total,
      restricted,
    };
    if (restricted <= 0) return this.i18n.counted(prefix, total, params);
    if (restricted >= total)
      return this.i18n.counted(prefix + "AllRestricted", total, params);
    return this.i18n.counted(prefix + "Mixed", total, params);
  }
  private outsideTemplateHref(id: string) {
    if (!this.api.config?.templateDesignerFrontend) return "";
    return resourceLink(
      { "@id": id, resourceType: "template" },
      this.api.config,
      "",
      location.href,
    );
  }
  private outsideInstanceHref(id: string) {
    if (!this.api.config?.workspaceFrontend) return "";
    return resourceLink(
      { "@id": id, resourceType: "instance" },
      this.api.config,
      "",
      location.href,
    );
  }
  private outsideFolderHref(folderId: string) {
    return resourceLink(
      { "@id": folderId, resourceType: "folder" },
      this.api.config,
      "",
      "",
    );
  }
  check(item: DeletionItem) {
    const key = !item.deletable
      ? "NoPermission"
      : item.protectedFolder
        ? "ProtectedItem"
        : item.instancesOutside
          ? "ExternalCount"
          : "Eligible";
    // Only the check of outside instances states a number. The other checks state one fact,
    // whatever the count beside them.
    if (key !== "ExternalCount") return this.i18n.t("FolderDeletion." + key);
    const restricted = item.instancesOutsideRestricted ?? 0;
    if (restricted <= 0)
      return this.i18n.counted("FolderDeletion.ExternalCount", item.instancesOutside);
    if (restricted >= item.instancesOutside)
      return this.i18n.counted(
        "FolderDeletion.ExternalCountAllRestricted",
        item.instancesOutside,
      );
    return this.i18n.counted(
      "FolderDeletion.ExternalCountMixed",
      item.instancesOutside,
      { count: item.instancesOutside, restricted },
    );
  }
  parent(item: DeletionItem) {
    const parent = this.itemsById().get(item.parentId);
    return parent ? this.itemName(parent) : "";
  }
  itemName(item: DeletionItem) {
    return item.id === null
      ? this.i18n.t("FolderDeletion.Restricted")
      : item.name || this.i18n.t("Common.Untitled");
  }
}
