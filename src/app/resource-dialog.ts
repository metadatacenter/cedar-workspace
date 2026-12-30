import {
  Collection,
  mintResourceId,
  resourceSelector,
  resourcePathId,
} from "./resource-address";
import { OperationCoordinator } from "./operation-coordinator";
import {
  refusedToNonOwner,
  refusedVersionOrder,
  renumberingRefusal,
  writeRequiresRecovery,
} from "./write-failure";
import {
  ActionJournalStore,
  actionJournalScope,
  journaledActions,
} from "./action-journal";
import { validAccessReport } from "./access-validation";
import { validListing } from "./resource";
import { Tooltip } from "./tooltip";
import { validMoveTarget } from "./resource-moves";
import { Confirmation } from "./confirmation";
import { DialogKeyboard } from "./dialog-keyboard";
import { Icon } from "./icon";
import { FolderList, FolderSort } from "./folder-list";
import { folderNameRefusal, refusedFolderName, refusedTakenName } from "./folder-name";
import { focusTakenFrom } from "./focus-return";
import {
  FIRST_VERSION,
  Version,
  VersionPicker,
  compareVersions,
  formatVersion,
  parseVersion,
  stepVersion,
} from "./version-picker";
import {
  AfterViewInit,
  Component,
  ElementRef,
  EventEmitter,
  Input,
  OnDestroy,
  OnInit,
  Output,
  ViewChild,
  afterNextRender,
  Injector,
  inject,
  signal,
} from "@angular/core";
import { FormsModule } from "@angular/forms";
import { TranslatePipe } from "@ngx-translate/core";
import { Backend, HttpError, failureText } from "./backend.service";
import {
  Resource,
  Listing,
  collections,
  resourceIcon,
  title,
  can,
  openThroughAFolder,
  openThroughText,
  previousVersions,
} from "./resource";
import { I18n } from "./i18n";
import { ServerLanguage } from "./server-text";
import { StatusRegion } from "./status-region";
import { record } from "./access-validation";
/** What an action left: the item it made, moved or changed, and the folder it put the item in, if any. */
export interface ActionOutcome {
  id: string | null;
  name: string;
  /** Named only when the dialog read the folder, which it does for a destination the person chose. */
  folder?: Resource;
}
/** The permission a recovered action needs before the dialog may retry it. */
const recoveryCapabilities: Readonly<Record<string, string>> = {
  rename: "updateResource",
  move: "moveResource",
  delete: "deleteResource",
  "make-open": "enableOpenView",
  "make-not-open": "disableOpenView",
  // The server allows a renumbering to whoever may publish the draft.
  renumber: "publish",
};

@Component({
  selector: "cedar-resource-dialog",
  imports: [
    Tooltip,
    DialogKeyboard,
    Icon,
    FolderList,
    VersionPicker,
    FormsModule,
    TranslatePipe,
    ServerLanguage,
    StatusRegion,
  ],
  templateUrl: "./resource-dialog.html",
})
export class ResourceDialog implements OnInit, AfterViewInit, OnDestroy {
  readonly confirmation = inject(Confirmation);
  protected readonly i18n = inject(I18n);
  @Input({ required: true }) action = "";
  @Input() resource?: Resource;
  /**
   * The items a Move of several concerns. The dialog then only asks for their destination, and
   * `chosen` gives it to the host, which moves them as a drag does.
   */
  @Input() resources: Resource[] = [];
  @Input({ required: true }) folder = "";
  /** The folder that holds the items, when the host shows its contents. */
  @Input() holder?: string;
  /** What the page calls the folder a new folder goes into, when the listing does not show that folder. */
  @Input() place = "";
  @Output() closed = new EventEmitter<void>();
  @Output() saved = new EventEmitter<ActionOutcome>();
  @Output() chosen = new EventEmitter<Resource>();
  @ViewChild("dialog", { static: true }) dialog!: ElementRef<HTMLDialogElement>;
  readonly api = inject(Backend);
  readonly title = (r: Resource) => title(r, this.i18n.t("Common.Untitled"));
  readonly resourceIcon = resourceIcon;
  // The path the confirmation read, which is fresher than the one the menu had.
  private openViewPath?: Resource[];
  // What changing the resource's own OpenView flag will do. Inside an open folder
  // it stays in OpenView either way, and the confirmation says so.
  openViewMessage(): string {
    const enabling = this.action === "make-open";
    const r = this.resource && {
      ...this.resource,
      pathInfo: this.openViewPath ?? this.resource.pathInfo,
    };
    if (r && openThroughAFolder(r))
      return openThroughText(
        r,
        this.i18n,
        enabling
          ? "ResourceDialog.AlreadyOpenThrough"
          : "ResourceDialog.StaysOpenThrough",
      );
    return this.i18n.t(
      enabling ? "ResourceDialog.WillBeOpen" : "ResourceDialog.WillNotBeOpen",
    );
  }
  readonly can = can;
  readonly busy = signal(true);
  readonly preparing = signal(true);
  readonly reloadRequired = signal(false);
  readonly inspectionRequired = signal(false);
  private get conditional() {
    return ["rename", "renumber", "move", "delete", "make-open", "make-not-open"].includes(this.action);
  }
  /** Whether the action is sent with the revision the dialog read. */
  private get revisioned() {
    return this.conditional || this.action === "publish";
  }
  private readonly injector = inject(Injector);
  readonly error = signal("");
  /** The browser refused the last record of this action, which a reload would then lose. */
  readonly journalStorageError = signal(false);
  readonly folders = signal<Resource[]>([]);
  readonly path = signal<Resource[]>([]);
  submitted = false;
  /** Whether this dialog has sent its action, after which a repeat may be needed though nothing on it changed. */
  private attempted = false;
  /** A name the server refused, and why. It applies until the person changes the name. */
  private refusedName: { name: string; reason: string } | null = null;
  /** A version the server found not above the draft's predecessor, which rules out every lower one too. */
  private refusedVersion: Version | null = null;
  /** How many instances the template to delete has, which the server keeps it for. */
  readonly instances = signal(0);
  name = "";
  description = "";
  version: Version = [0, 0, 1];
  currentSources: string[] = [];
  legacySources: string[] = [];
  target = "";
  targetResource?: Resource;
  targetOffset = 0;
  targetTotal = 0;
  folderSort: FolderSort = "name";
  /** The name the dialog last suggested for a copy, and the destination it was made for. */
  private suggested = { name: "", folder: "" };
  private initialValues: string | null = null;
  /**
   * The name, description and version the item had when the dialog last read it. A version that cannot
   * be read is null.
   */
  private stored: { name: string; description: string; version: Version | null } | null = null;
  private etag: string | null = null;
  private alive = true;
  // New folder, Copy and Create Draft mint the identity they create at the first submit and send it
  // with every attempt. A lookup of that identity, or of the version Publish last sent, settles a
  // lost reply.
  private identity: string | null = null;
  private sentVersion: Version | null = null;
  private journal?: ActionJournalStore;
  readonly state = new OperationCoordinator<"load" | "browse" | "write">();
  private originalFocus = document.activeElement as HTMLElement | null;
  @ViewChild(VersionPicker) private versionPicker?: VersionPicker;
  get headingIcon() {
    return (
      (
        {
          "new-folder": "folder",
          rename: "edit",
          copy: "copy",
          move: "move",
          delete: "delete",
          publish: "publish",
          renumber: "edit",
          draft: "new-record",
          "make-open": "globe",
          "make-not-open": "lock",
        } as Record<string, string>
      )[this.action] ?? "info"
    );
  }
  get heading() {
    const key = (
      {
        "new-folder": "ResourceDialog.Headings.NewFolder",
        rename: "ResourceDialog.Headings.Rename",
        copy: "ResourceDialog.Headings.Copy",
        move: "ResourceDialog.Headings.Move",
        delete: "ResourceDialog.Headings.Delete",
        publish: "ResourceDialog.Headings.Publish",
        renumber: "ResourceDialog.Headings.RenumberDraft",
        draft: "ResourceDialog.Headings.Draft",
        "make-open": "ResourceDialog.Headings.MakeOpen",
        "make-not-open": "ResourceDialog.Headings.MakeNotOpen",
      } as Record<string, string>
    )[this.action];
    return key ? this.i18n.t(key) : this.action;
  }
  /** The translation key for the submit button's text. */
  get submitLabel() {
    if (this.busy()) return "Common.Working";
    return (
      (
        {
          "new-folder": "ResourceDialog.Create",
          rename: "ResourceActions.Rename",
          copy: "ResourceActions.Copy",
          move: "ResourceActions.Move",
          delete: "ResourceActions.Delete",
          publish: "ResourceActions.Publish",
          renumber: "ResourceActions.RenumberDraft",
          draft: "ResourceActions.CreateDraft",
          "make-open": "ResourceActions.MakeOpen",
          "make-not-open": "ResourceActions.MakeNotOpen",
        } as Record<string, string>
      )[this.action] ?? "Common.Save"
    );
  }
  /** The items a Move concerns: several, or the one the dialog was opened on. */
  get moving(): Resource[] {
    return this.resources.length ? this.resources : this.resource ? [this.resource] : [];
  }
  movingIds: string[] = [];
  /** The folder that holds an item, by its path, and otherwise the one whose contents the host shows. */
  private holderOf(r: Resource): string | undefined {
    const path = (r === this.resource ? this.openViewPath : undefined) ?? r.pathInfo;
    return path?.filter((p) => p["@id"] !== r["@id"]).at(-1)?.["@id"] ?? this.holder;
  }
  /**
   * Whether the action would change nothing: a Rename that leaves the name and description as they are,
   * a renumbering to the version the draft has, or a Move to the folder that already holds every item.
   * After an attempt whose outcome is not known the stored state may already be the one asked for, and
   * the action can still be sent to settle it. Reloading settles a renumbering itself.
   */
  get unchanged(): boolean {
    if (this.action === "renumber")
      return !!this.stored?.version && compareVersions(this.version, this.stored.version) === 0;
    if (this.attempted || !this.stored) return false;
    if (this.action === "rename")
      return (
        this.name.trim() === this.stored.name.trim() &&
        this.description === this.stored.description
      );
    return (
      this.action === "move" &&
      this.moving.every((r) => {
        const holder = this.holderOf(r);
        return !!holder && resourceSelector(holder) === resourceSelector(this.target);
      })
    );
  }
  /** Whether the form can be sent as it stands. A name or version that is wrong is said on sending. */
  get sendable(): boolean {
    return (
      !this.reloadRequired() &&
      this.destinationAllowed &&
      !this.unchanged &&
      !this.instances() &&
      !this.versionPicker?.incomplete()
    );
  }
  get choosesFolder() {
    return ["copy", "move", "draft"].includes(this.action);
  }
  ngAfterViewInit() {
    this.dialog.nativeElement.showModal();
  }
  ngOnDestroy() {
    this.alive = false;
    this.state.dispose();
    const dialog = this.dialog?.nativeElement;
    if (dialog?.open) dialog.close?.();
    if (this.originalFocus?.isConnected) this.originalFocus.focus();
  }
  ngOnInit() {
    this.movingIds = this.moving.map((r) => r["@id"]);
    void this.load();
  }
  private values() {
    // Browsing a destination changes navigation, not authored content to preserve.
    return JSON.stringify([this.name, this.description, this.version]);
  }
  async close() {
    if (!this.alive || (this.busy() && !this.preparing())) return;
    const decision = this.state.checkpoint();
    const values = this.values();
    const resource = this.resource;
    const action = this.action;
    // Publishing, renumbering and drafting ask only for a version, which is quick to choose again.
    if (
      !["publish", "renumber", "draft"].includes(this.action) &&
      this.initialValues !== null &&
      this.values() !== this.initialValues &&
      !(await this.confirmation.confirm(
        this.i18n.t("ResourceDialog.DiscardChanges"),
      ))
    )
      return;
    if (
      !decision() || this.values() !== values || this.resource !== resource ||
      this.action !== action || (this.busy() && !this.preparing())
    ) return;
    // Closing abandons an action whose outcome is known. One whose outcome is unknown is kept, so
    // reopening it cannot send a second copy, folder or draft.
    if (!this.inspectionRequired()) this.forget();
    this.alive = false;
    this.state.dispose();
    this.closed.emit();
  }
  async load() {
    if (!this.alive || this.inspectionRequired() || (this.busy() && !this.preparing())) return;
    const recovering = this.reloadRequired();
    const draft = { name: this.name, description: this.description, version: this.version };
    const destination = recovering ? this.target : this.folder;
    const operation = this.state.begin("load", ["browse"]);
    let storedVersion: Version | null = null;
    this.busy.set(true);
    this.etag = null;
    this.error.set("");
    try {
      const r = this.resource;
      this.target = this.folder;
      if (r) {
        this.name = this.action === "copy" ? this.copyName(r, new Set()) : this.title(r);
        this.suggested = { name: this.name, folder: "" };
        this.description = r["schema:description"] || "";
        const current = parseVersion(r["pav:version"]);
        // A draft starts at the next patch, the first version it may take.
        if (current)
          this.version =
            this.action === "draft" ? stepVersion(current, 2, 1) : current;
        if (this.revisioned) {
          const reply = await this.api.snapshot(
            r,
            ["delete", "rename", "publish", "renumber"].includes(this.action),
            operation.signal,
          );
          if (!operation.current()) return;
          // The read must be of this item and carry its revision, which the action is sent with.
          if (reply.data?.["@id"] !== r["@id"] || !reply.etag?.trim())
            throw new Error(this.i18n.t("ResourceDialog.NoRevision"));
          if (this.action === "renumber") {
            storedVersion = parseVersion(reply.data["pav:version"]);
            // The draft already has the version asked for, so the attempt whose reply was lost took effect.
            if (recovering && storedVersion && compareVersions(storedVersion, draft.version) === 0) {
              operation.finish();
              this.saved.emit(this.outcome());
              return;
            }
            if (storedVersion) this.version = storedVersion;
          }
          if (recovering && this.conditional) {
            const report = await this.api.report(r, operation.signal);
            if (!operation.current()) return;
            const capability = recoveryCapabilities[this.action];
            if (!capability || !validAccessReport(report.data, r) || !can(report.data, capability))
              throw new Error(this.i18n.t("ResourceDialog.RecoveryDenied"));
          }
          if (this.action === "publish") {
            const explicit = publicationSources(reply.data, true);
            this.currentSources = publicationSources(reply.data);
            this.legacySources = this.currentSources.filter((key) => !explicit.includes(key));
          }
          this.etag = reply.etag;
          this.openViewPath = reply.data.pathInfo;
          if (this.action === "delete" && r.resourceType === "template") {
            const instances = await this.countInstances(r, operation.signal);
            if (!operation.current()) return;
            this.instances.set(instances);
          }
          this.name = this.title({ ...r, ...reply.data });
          this.description = reply.data["schema:description"] || "";
        }
      }
      if (!operation.current()) return;
      if (this.choosesFolder)
        await this.list(destination, 0, this.folderSort, false);
      if (!operation.current()) return;
      if (!this.error()) this.reloadRequired.set(false);
      if (!recovering) this.adoptRetained();
      operation.finish();
    } catch (e) {
      operation.fail(e);
      if (operation.current()) this.fail(e);
    } finally {
      if (!operation.current()) return;
      this.busy.set(
        this.state.report.some((entry) => entry.status === "pending"),
      );
      this.initialValues = this.values();
      this.stored = { name: this.name, description: this.description, version: storedVersion };
      if (recovering) Object.assign(this, draft);
      if (this.alive) {
        this.preparing.set(false);
        afterNextRender(
          () => {
            if (!this.alive) return;
            const dialog = this.dialog.nativeElement;
            const first =
              dialog.querySelector<HTMLElement>("[autofocus]:not(:disabled)") ||
              dialog.querySelector<HTMLElement>("button:not(:disabled)") ||
              dialog;
            first.focus();
            // Typing replaces the old name. The form writes the name to its field a moment after it
            // renders, which would drop a selection made here.
            if (this.action === "rename" && !recovering && first instanceof HTMLInputElement)
              queueMicrotask(() => first.select());
          },
          { injector: this.injector },
        );
      }
    }
  }
  /**
   * How many instances a template has, those the person cannot see included. The count only spares them a
   * question whose answer the server would refuse, so a count that cannot be read counts as none.
   */
  private async countInstances(r: Resource, signal: AbortSignal): Promise<number> {
    try {
      const count = (await this.api.report(r, signal)).data?.numberOfInstances;
      return count !== undefined && Number.isSafeInteger(count) && count > 0 ? count : 0;
    } catch {
      return 0;
    }
  }
  fail(e: unknown) {
    // Only a rename holds what the person typed; the dialog's other actions have nothing to keep.
    this.error.set(failureText(e, this.i18n, this.action === "rename"));
  }
  /**
   * Show another destination. While the last attempt needs recovery the dialog stays at the
   * destination that attempt went to, since Retry settles that attempt there.
   */
  browse(id: string, offset = 0, sort: FolderSort = this.folderSort) {
    if (this.reloadRequired()) return Promise.resolve();
    return this.list(id, offset, sort, true);
  }
  /** The first name for a copy that no item in the destination has: "(copy)", then "(copy 2)" and so on. */
  private copyName(r: Resource, taken: ReadonlySet<string>): string {
    const name = this.title(r);
    let suggestion = this.i18n.t("ResourceDialog.CopyName", { name });
    for (let number = 2; taken.has(suggestion); number++)
      suggestion = this.i18n.t("ResourceDialog.CopyNameNumbered", { name, number });
    return suggestion;
  }
  /**
   * The names of the 500 items made last in a folder, where earlier copies are found however many the
   * folder holds. The names only improve a suggestion, so a folder whose items cannot be read gives none.
   */
  private async namesIn(id: string, signal: AbortSignal): Promise<Set<string>> {
    try {
      const { data } = await this.api.request<Listing>(
        "/folders/" + encodeURIComponent(resourcePathId(id)) + "/contents?sort=-createdOnTS&limit=500&offset=0",
        "GET",
        undefined,
        undefined,
        signal,
      );
      return new Set(validListing(data) ? data.resources.map((r) => this.title(r)) : []);
    } catch {
      return new Set();
    }
  }
  /** Suggest a name that is free in the destination, unless the person has typed one. */
  private suggestName(folder: string, taken: ReadonlySet<string>) {
    if (!this.resource) return;
    const untouched = this.name === this.suggested.name;
    this.suggested = { name: this.copyName(this.resource, taken), folder };
    if (!untouched) return;
    this.name = this.suggested.name;
    if (this.initialValues !== null) this.initialValues = this.values();
  }
  private async list(id: string, offset: number, sort: FolderSort, adopt: boolean) {
    if (!this.alive || this.state.report.some(op => op.scope === "write" && op.status === "pending")) return;
    const operation = this.state.begin("browse");
    const refocus = this.focusTaken();
    this.error.set("");
    this.busy.set(true);
    try {
      const [reply, targetReply, taken] = await Promise.all([
        this.api.request<Listing>(
          "/folders/" +
            encodeURIComponent(resourcePathId(id)) +
            "/contents?resource_types=folder&sort=" +
            sort +
            "&limit=50&offset=" +
            offset,
          "GET",
          undefined,
          undefined,
          operation.signal,
        ),
        this.api.request<Resource>(
          "/folders/" + encodeURIComponent(resourcePathId(id)),
          "GET",
          undefined,
          undefined,
          operation.signal,
        ),
        this.action === "copy" && this.suggested.folder !== id ? this.namesIn(id, operation.signal) : null,
      ]);
      if (!operation.current()) return;
      if (!validListing(reply.data))
        throw new Error(this.i18n.t("Errors.InvalidListing"));
      const targetResource = targetReply.data;
      this.target = id;
      this.folderSort = sort;
      this.targetOffset = offset;
      this.targetTotal = reply.data.totalCount;
      this.folders.set(reply.data.resources);
      this.path.set(reply.data.pathInfo || []);
      this.targetResource = targetResource;
      if (taken) this.suggestName(id, taken);
      this.error.set("");
      // Choosing the destination of an unfinished action picks that action up again.
      if (adopt) this.adoptRetained();
      operation.finish();
    } catch (e) {
      operation.fail(e);
      if (operation.current()) this.fail(e);
    } finally {
      if (operation.current()) {
        this.busy.set(
          this.state.report.some((entry) => entry.status === "pending"),
        );
        refocus();
      }
    }
  }
  /**
   * Note focus that browsing, saving or a check takes, to return it when they end. Each disables
   * the dialog's controls, and browsing replaces the folder whose button had focus.
   */
  private focusTaken() {
    return focusTakenFrom(this.dialog?.nativeElement, this.injector);
  }
  sortFolders(sort: FolderSort) {
    void this.browse(this.target, 0, sort);
  }
  get destinationAllowed() {
    // Moving is held to the rule dragging shares: never into itself or below itself.
    if (this.action === "move" && this.moving.length)
      return (
        !!this.targetResource &&
        validMoveTarget(this.moving, this.targetResource)
      );
    return (
      !this.choosesFolder ||
      (!!this.targetResource &&
        can(
          this.targetResource,
          this.action === "move" ? "moveIntoFolder" : "copyIntoFolder",
        ) &&
        this.target !== this.resource?.["@id"])
    );
  }
  get nameError(): string {
    if (!["new-folder", "rename", "copy"].includes(this.action)) return "";
    const name = this.name.trim();
    if (!name) return this.i18n.t("ResourceDialog.NameRequired");
    const reason = this.namesFolder ? folderNameRefusal(name, this.i18n) : "";
    return reason || (this.refusedName?.name === name ? this.refusedName.reason : "");
  }
  private get namesFolder() {
    return (
      this.action === "new-folder" ||
      (this.action === "rename" && this.resource?.resourceType === "folder")
    );
  }
  /** Why the server refused the name on the form, or nothing when it refused for another reason. */
  private nameRefusal(e: unknown): string {
    if (!["new-folder", "rename"].includes(this.action)) return "";
    if (refusedTakenName(e))
      return this.i18n.t("ResourceDialog.NameTaken", { name: this.name.trim() });
    return this.namesFolder ? refusedFolderName(e, this.i18n) : "";
  }
  /**
   * The resource server refuses a draft that does not raise the version, a
   * publication that lowers it and a renumbering that does not leave the draft
   * above the version before it. Below 0.0.1 is refused here even when the current
   * version cannot be read, since no artifact is numbered lower.
   */
  get versionError() {
    if (compareVersions(this.version, FIRST_VERSION) < 0)
      return this.i18n.t("ResourceDialog.VersionNotBefore", {
        version: formatVersion(FIRST_VERSION),
      });
    if (this.action === "renumber") return this.renumberingError;
    const current = parseVersion(this.resource?.["pav:version"]);
    if (!current) return "";
    const order = compareVersions(this.version, current);
    const version = formatVersion(current);
    if (this.action === "draft" && order <= 0)
      return this.i18n.t("ResourceDialog.VersionAfter", { version });
    if (this.action === "publish" && order < 0)
      return this.i18n.t("ResourceDialog.VersionNotBefore", { version });
    return "";
  }
  /**
   * A draft can be renumbered up or down while it stays above the version before it. The history lists
   * only the versions the person may read, so the closest one listed can be older than the draft's
   * predecessor. The server then has the last word.
   */
  private get renumberingError() {
    const previous = parseVersion(
      this.resource && previousVersions(this.resource)[0]?.["pav:version"],
    );
    if (previous && compareVersions(this.version, previous) <= 0)
      return this.i18n.t("ResourceDialog.VersionAfter", { version: formatVersion(previous) });
    if (this.refusedVersion && compareVersions(this.version, this.refusedVersion) <= 0)
      return this.i18n.t("ResourceDialog.VersionNotAbovePrevious", {
        version: formatVersion(this.refusedVersion),
      });
    return "";
  }
  async submit() {
    if (!this.alive || this.busy() || !this.sendable) return;
    this.submitted = true;
    if (this.nameError || this.versionError) return;
    if (this.resources.length) {
      if (this.targetResource) this.chosen.emit(this.targetResource);
      return;
    }
    // What is created gets its identity before the first attempt and keeps it for every later one,
    // so a repeat can never create a second folder, copy or draft. Until the deployment's base is
    // known no identity can be minted, and the server mints one as it always has.
    const collection = this.createdCollection();
    if (collection) this.identity ??= mintResourceId(collection);
    const operation = this.state.begin("write", ["load", "browse"]);
    const refocus = this.focusTaken();
    this.busy.set(true);
    this.error.set("");
    const r = this.resource;
    const id = r?.["@id"];
    const journaled = this.journaled;
    let attempted = false;
    let created: unknown;
    try {
      if (this.revisioned && !this.etag)
        throw new Error(this.i18n.t("ResourceDialog.NoRevision"));
      this.sentVersion = this.version;
      if (journaled) this.retain(true);
      attempted = true;
      this.attempted = true;
      switch (this.action) {
        case "new-folder": {
          const folder = {
            folderId: resourceSelector(this.folder),
            "schema:name": this.name.trim(),
            "schema:description": this.description.trim(),
          };
          created = (
            await (this.identity
              ? this.api.request(
                  "/folders/" + encodeURIComponent(resourcePathId(this.identity)),
                  "PUT",
                  { "@id": this.identity, ...folder },
                )
              : this.api.request("/folders", "POST", folder))
          )?.data;
          break;
        }
        case "rename":
          await this.api.request(
            this.api.path(this.resource!),
            "PATCH",
            {
              "schema:name": this.name.trim(),
              "schema:description": this.description,
            },
            this.etag,
          );
          break;
        case "copy":
          created = (
            await this.api.request("/command/copy-artifact-to-folder", "POST", {
              "@id": resourceSelector(id!),
              targetFolderId: resourceSelector(this.target),
              nameTemplate: this.name.trim(),
              ...(this.identity ? { copyId: this.identity } : {}),
            })
          )?.data;
          break;
        case "move":
          await this.api.request(
            "/command/move-resource-to-folder",
            "POST",
            { "@id": resourceSelector(id!), targetFolderId: resourceSelector(this.target) },
            this.etag,
          );
          break;
        case "publish":
          await this.api.request(
            this.api.path(this.resource!) + "/publication",
            "PATCH",
            {
              newVersion: formatVersion(this.version),
            },
            this.etag,
          );
          break;
        case "renumber":
          await this.api.request(
            this.api.path(this.resource!) + "/version",
            "PATCH",
            { newVersion: formatVersion(this.version) },
            this.etag,
          );
          break;
        case "draft":
          created = (
            await this.api.request("/command/create-draft-artifact", "POST", {
              "@id": resourceSelector(id!),
              newVersion: formatVersion(this.version),
              folderId: resourceSelector(this.target),
              // The draft is shared as the version it is drafted from is.
              propagateSharing: true,
              newFolderName: null,
              ...(this.identity ? { draftId: this.identity } : {}),
            })
          )?.data;
          break;
        case "delete":
          await this.api.request(
            this.api.path(r!),
            "DELETE",
            undefined,
            this.etag,
          );
          break;
        case "make-open":
        case "make-not-open":
          await this.api.request(
            this.api.path(r!),
            "PATCH",
            { isOpen: this.action === "make-open" },
            this.etag,
          );
          break;
        default:
          throw new Error(this.i18n.t("ResourceDialog.UnknownAction"));
      }
      // The outcome is known even when this dialog is no longer open to report it.
      if (journaled) this.forget();
      if (operation.current()) {
        operation.finish();
        this.saved.emit(this.outcome(created));
      }
    } catch (e) {
      operation.fail(e);
      const nameRefusal = operation.current() ? this.nameRefusal(e) : "";
      if (nameRefusal) {
        // Nothing was written, so another name can be sent at once, under the same identity.
        this.refusedName = { name: this.name.trim(), reason: nameRefusal };
        this.attempted = false;
        if (journaled) this.retain(false);
      } else if (operation.current() && this.action === "move" && refusedTakenName(e)) {
        // Nothing moved, and another folder can be chosen at once.
        this.attempted = false;
        this.error.set(this.i18n.t("ResourceDialog.NameTakenThere", { name: this.name.trim() }));
      } else if (operation.current() && this.action === "renumber" && refusedVersionOrder(e)) {
        // Nothing was written, and another version can be sent at once.
        this.refusedVersion = this.version;
      } else if (operation.current() && this.ownerOnly(e)) {
        // Only the owner may publish an artifact, renumber it or create a draft of it. Nothing happened, so
        // nothing is kept for a later attempt to settle, and the identity this attempt was sent under is
        // discarded.
        this.forget();
        this.identity = null;
        this.error.set(
          this.i18n.t(
            this.action === "publish"
              ? "ResourceDialog.PublishOnlyByOwner"
              : this.action === "renumber"
                ? "ResourceDialog.RenumberOnlyByOwner"
                : "ResourceDialog.DraftOnlyByOwner",
          ),
        );
      } else if (operation.current()) {
        if (writeRequiresRecovery(e)) {
          this.reloadRequired.set(true);
          // New folder, copy, draft and publication settle a lost reply by lookup rather than a revision reload.
          this.inspectionRequired.set(attempted && !this.conditional);
        }
        if (journaled && attempted) this.retain(this.inspectionRequired());
        // An identity already taken may be this action's own earlier attempt. The status names
        // Retry, and the transport's "changed since it was read" does not apply.
        const occupied =
          !!this.identity &&
          e instanceof HttpError &&
          [409, 412, 428].includes(e.status);
        const renumbering = this.action === "renumber" ? renumberingRefusal(e) : "";
        if (occupied) this.error.set("");
        else if (renumbering) this.error.set(this.i18n.t(renumbering));
        else this.fail(e);
      }
    } finally {
      if (operation.current()) {
        this.busy.set(false);
        refocus();
      }
    }
  }
  /** What the action left, once it has succeeded. `reply` is what the server answered, which names an item it created. */
  private outcome(reply?: unknown): ActionOutcome {
    const named = record(reply) && typeof reply["@id"] === "string" ? reply["@id"] : null;
    const name = this.name.trim();
    switch (this.action) {
      case "new-folder":
        return { id: this.identity ?? named, name, folder: { "@id": this.folder, resourceType: "folder" } };
      case "copy":
      case "draft":
        return { id: this.identity ?? named, name, folder: this.targetResource };
      case "move":
        return { id: this.resource?.["@id"] ?? null, name, folder: this.targetResource };
      default:
        return { id: this.resource?.["@id"] ?? null, name };
    }
  }
  // An action is kept and looked up by what identifies its outcome: the identity it creates, or for
  // Publish the version it sends.
  private get journaled() {
    return (
      journaledActions.includes(this.action) &&
      (this.action === "publish" || !!this.identity)
    );
  }
  /** Whether the server refused this version action because the person is not the artifact's owner. */
  private ownerOnly(error: unknown) {
    return ["publish", "renumber", "draft"].includes(this.action) && refusedToNonOwner(error);
  }
  /** Retry offers a lookup only where one can settle the outcome. */
  get settles() {
    return (
      this.inspectionRequired() &&
      this.journaled &&
      (this.action !== "publish" || !!this.sentVersion)
    );
  }
  /**
   * Learn whether the action whose reply was lost took effect, without sending it again. It did: the
   * dialog completes as on success. It did not: submit is offered again with the same identity and
   * values. Anything else leaves the dialog as it was, and Retry can be used again.
   */
  async settle() {
    if (!this.alive || !this.settles || this.busy()) return;
    const operation = this.state.begin("write", ["load", "browse"]);
    const refocus = this.focusTaken();
    this.busy.set(true);
    this.error.set("");
    try {
      const outcome = await this.lookup();
      if (!operation.current()) return;
      if (outcome === "unresolved")
        throw new Error(this.i18n.t("Errors.InvalidResourceReport"));
      if (outcome === "committed") {
        this.forget();
        operation.finish();
        this.saved.emit(this.outcome());
        return;
      }
      this.reloadRequired.set(false);
      this.inspectionRequired.set(false);
      this.retain(false);
      operation.finish();
    } catch (e) {
      operation.fail(e);
      if (operation.current()) this.fail(e);
    } finally {
      if (operation.current()) {
        this.busy.set(false);
        refocus();
      }
    }
  }
  private async lookup(): Promise<"committed" | "absent" | "unresolved"> {
    const r = this.resource;
    const same = (a: unknown, b: unknown) =>
      typeof a === "string" &&
      typeof b === "string" &&
      resourceSelector(a) === resourceSelector(b);
    // Not found answers the question. Any other refusal leaves it open.
    const read = async (path: string) => {
      try {
        return (await this.api.request<Record<string, unknown>>(path)).data;
      } catch (e) {
        if (e instanceof HttpError && e.status === 404) return null;
        throw e;
      }
    };
    const address = (collection: string, id: string) =>
      "/" + collection + "/" + encodeURIComponent(resourcePathId(id));
    switch (this.action) {
      case "new-folder": {
        const folder = await read(address("folders", this.identity!));
        if (!folder) return "absent";
        const path = (folder as unknown as Resource).pathInfo;
        // The parent is the second-to-last folder of the path.
        return same(folder["@id"], this.identity) &&
          Array.isArray(path) &&
          same(path.at(-2)?.["@id"], this.folder)
          ? "committed"
          : "unresolved";
      }
      case "copy":
      case "draft": {
        const artifact = await read(
          address(collections[r!.resourceType], this.identity!),
        );
        if (!artifact) return "absent";
        const source =
          this.action === "copy" ? "pav:derivedFrom" : "pav:previousVersion";
        return same(artifact["@id"], this.identity) &&
          same(artifact[source], r!["@id"])
          ? "committed"
          : "unresolved";
      }
      case "publish": {
        let reply: { data: Record<string, unknown>; etag?: string | null } | null;
        try {
          reply = await this.api.request<Record<string, unknown>>(
            address(collections[r!.resourceType], r!["@id"]),
          );
        } catch (e) {
          if (e instanceof HttpError && e.status === 404) reply = null;
          else throw e;
        }
        const source = reply?.data;
        // An item that no longer exists can be neither published nor found unpublished.
        if (!source) throw new Error(this.i18n.t("Errors.ItemDeleted"));
        if (
          source?.["bibo:status"] === "bibo:published" &&
          source["pav:version"] === formatVersion(this.sentVersion!)
        )
          return "committed";
        if (
          source?.["bibo:status"] === "bibo:draft" &&
          source["pav:version"] === r!["pav:version"]
        ) {
          if (reply?.etag?.trim()) this.etag = reply.etag;
          return "absent";
        }
        return "unresolved";
      }
    }
    return "unresolved";
  }
  /** The collection the action creates in, or null for an action that creates nothing. */
  private createdCollection(): Collection | null {
    if (this.action === "new-folder") return "folders";
    if ((this.action === "copy" || this.action === "draft") && this.resource)
      return collections[this.resource.resourceType] as Collection;
    return null;
  }
  // Each action on each item at each destination has its own journal entry. Without a deployment,
  // an account or browser storage, nothing is kept and the dialog works as before.
  private journalStore(): ActionJournalStore | null {
    if (!journaledActions.includes(this.action)) return null;
    try {
      const deployment = this.api.config?.resourceRestAPI;
      const account = this.api.userId;
      if (!deployment || !account) return null;
      const destination =
        this.action === "new-folder"
          ? this.folder
          : this.action === "publish"
            ? ""
            : this.target;
      return new ActionJournalStore(
        actionJournalScope(
          deployment,
          account,
          this.action,
          resourceSelector(this.resource?.["@id"] ?? ""),
          resourceSelector(destination),
        ),
        sessionStorage,
      );
    } catch {
      return null;
    }
  }
  private retain(uncertain: boolean) {
    const store = this.journalStore();
    // A destination chosen after an attempt that did not happen moves the entry there.
    if (this.journal && this.journal.scope !== store?.scope) this.forget();
    if (!store) return;
    this.journal = store;
    try {
      store.write({
        format: "cedar-workspace-action",
        version: 1,
        scope: store.scope,
        id: this.identity,
        values: {
          name: this.name,
          description: this.description,
          version: this.sentVersion ?? this.version,
        },
        uncertain,
      });
      this.journalStorageError.set(false);
    } catch {
      this.journalStorageError.set(true);
    }
  }
  private forget() {
    try {
      this.journal?.clear();
    } catch {}
    this.journal = undefined;
    this.journalStorageError.set(false);
  }
  // A dialog takes up the entry for its action, item and destination: the identity, the values, and
  // whether the outcome is still unknown. A dialog that has sent nothing takes up any entry. One that
  // has sent takes up only an entry whose outcome is unknown, since sending its own identity to that
  // destination would replace the entry and could create a second copy, folder or draft there.
  private adoptRetained() {
    if (this.reloadRequired()) return;
    const store = this.journalStore();
    if (!store || store.scope === this.journal?.scope) return;
    let entry;
    try {
      entry = store.read(this.createdCollection());
    } catch {
      return;
    }
    if (!entry) return;
    const hadLocalAttempt = !!(this.identity || this.journal || this.sentVersion);
    if (this.journal) this.forget();
    this.journal = store;
    this.identity = entry.id;
    if (entry.uncertain || !hadLocalAttempt) {
      this.sentVersion = entry.values.version;
      this.name = entry.values.name;
      this.description = entry.values.description;
      this.version = entry.values.version;
    }
    if (entry.uncertain) {
      this.reloadRequired.set(true);
      this.inspectionRequired.set(true);
    }
  }
}

/** Inspect the actual revision being published, including bound caches and nested rules.
 * The two legacy floating BioPortal keys are candidates for current-only service.
 * Explicit pins and similarly named sources at other providers stay independent. */
export function publicationSources(document: unknown, explicitOnly = false): string[] {
  const found = new Set<string>();
  const visit = (value: unknown, rules: boolean) => {
    if (!value || typeof value !== "object") return;
    if (Array.isArray(value)) {
      for (const item of value) visit(item, rules);
      return;
    }
    const node = value as Record<string, unknown>;
    if (rules) {
      const name = node["sourceAcronym"] ?? node["acronym"] ?? node["source"];
      const acronym =
        typeof name === "string"
          ? name.replace(/^https?:\/\/data\.bioontology\.org\/ontologies\//, "")
          : "";
      const system = String(node["sourceSystem"] ?? "bioportal")
        .trim()
        .toLowerCase();
      const pin = node["version"];
      if (
        (system === "bioportal-current" || (!explicitOnly && system === "bioportal")) &&
        (acronym === "GAZ" || acronym === "HHEARVS") &&
        (pin == null ||
          (typeof pin === "string" && pin.toLowerCase() === "latest"))
      )
        found.add(acronym);
    }
    for (const [key, child] of Object.entries(node)) {
      if (key === "_valueConstraints") visit(child, true);
      else if (
        rules &&
        [
          "ontologies",
          "classes",
          "branches",
          "values",
          "exclude",
          "of",
          "resolved",
        ].includes(key)
      )
        visit(child, true);
      else if (
        !rules &&
        (key === "properties" || key === "items" || key === "oneOf")
      )
        visit(child, false);
      else if (
        !rules &&
        typeof child === "object" &&
        child !== null &&
        !Array.isArray(child) &&
        ("_valueConstraints" in child ||
          "properties" in child ||
          "items" in child)
      )
        visit(child, false);
    }
  };
  visit(document, false);
  return [...found].sort();
}
