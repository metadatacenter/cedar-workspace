import { resourceSelector, resourcePathId, resourceIri } from "./resource-address";
import { OperationCoordinator } from "./operation-coordinator";
import { validListing } from "./resource";
import { validResourceReport } from "./resource-report";
import { TooltipController } from "./tooltip-controller";
import { Tooltip } from "./tooltip";
import {
  CdkDropList,
  CdkDragMove,
  CdkDragEnd,
  CdkDragStart,
} from "@angular/cdk/drag-drop";
import { ExplorerSelection } from "./explorer-selection";
import { ResourceMoves, validMoveShape } from "./resource-moves";
import { CopyButton } from "./copy-button";
import { categoryLabels } from "./category";
import { leaveListing } from "./listing-return";
import { DescriptionChange, DescriptionEditor } from "./description-editor";
import { answerSearch } from "./answer-search";
import { SortMenu } from "./sort-menu";
import { CloseOnFocusOut, focusLeaves } from "./menu-focus";
import { ResourceFilters } from "./resource-filters";
import {
  ListingFilters,
  filtersFromParams,
  filterQuery,
} from "./listing-filters";
import {
  ListingPreferences,
  SavedListing,
  defaultPreferences,
  filterPreferences,
  listingSort,
  preferenceParams,
  preferenceQuery,
  preferencesFromParams,
  sortPreferences,
} from "./listing-preferences";
import { ArtifactPreview } from "./artifact-preview";
import { DownloadDialog } from "./download-dialog";
import { Toast } from "./toast";
import {
  ReturnAffix,
  actions,
  type Action,
} from "./explorer-row";
import { ExplorerRows } from "./explorer-rows";
import {
  ChangeDetectionStrategy,
  ChangeDetectorRef,
  Component,
  DestroyRef,
  HostListener,
  inject,
  linkedSignal,
  signal,
  afterNextRender,
  ElementRef,
  Injector,
  computed,
  effect,
} from "@angular/core";
import { FriendlyDatePipe } from "./friendly-date";
import { NgTemplateOutlet } from "@angular/common";
import { FormsModule } from "@angular/forms";
import { TranslatePipe } from "@ngx-translate/core";
import { ActivatedRoute, NavigationStart, Router, RouterLink } from "@angular/router";
import { takeUntilDestroyed } from "@angular/core/rxjs-interop";
import { Backend, HttpError } from "./backend.service";
import {
  Resource,
  Listing,
  title,
  can,
  offeredInOpenView,
  versioned,
  listingPath,
  resourceIcon,
  resourceLink,
  collections,
  statusText,
  statusLanguage,
} from "./resource";
import { Icon } from "./icon";
import { FolderDeletionDialog } from "./folder-deletion-dialog";
import { ResourceDialog } from "./resource-dialog";
import { PermissionsDialog } from "./permissions-dialog";
import { VersionDiffDialog, comparableVersions } from "./version-diff-dialog";
import { I18n } from "./i18n";
import { PageTitles } from "./page-title";
import { ServerText, TextPart, serverLanguage } from "./server-text";
import { StatusRegion } from "./status-region";
import { NoticeRepeater } from "./notice-repeater";
import { returnFocus } from "./focus-return";
import { TabList } from "./tab-list";
import { AppHeader } from "./app-header";
import { webAddress } from "./web-address";
export { actions, type Action };
/** The query parameter naming the artifact to select once the listing is loaded. */
const SELECTED_PARAM = "selected";
/** The query parameter naming the Info panel tab to show that artifact on. */
const TAB_PARAM = "tab";
/**
 * The query parameter that keeps the listing in list view. Grid is the default and goes unnamed. The
 * address carries the choice, as it carries sorting, so a return from an editor and a reload keep it.
 */
const VIEW_PARAM = "view";
/** The Info panel's tabs: the artifact's details, and its version and history. */
type InfoTab = "info" | "version";
/** The tab a query parameter names, which is Details for a value that names none. */
const infoTab = (value: string | null): InfoTab => (value === "version" ? value : "info");

const emptyStringSet = new Set<string>();

function sameStringSet(a: Set<string>, b: Set<string>): boolean {
  if (a.size !== b.size) return false;
  for (const value of a) if (!b.has(value)) return false;
  return true;
}

/** One read of an artifact's report, and whether its answer may still be published. */
interface ReportClaim {
  /** Whether no report of the same artifact began after this one. */
  latest(): boolean;
  /** Whether no report of the same artifact that began after this one has been published. */
  publishable(): boolean;
  /** Records that this report's answer was published. */
  published(): void;
}

/**
 * Orders the reports that detail, menus, background enrichment and description saves publish into
 * the same resource state. The decision is taken when an answer arrives, not when its read begins.
 * An answer is published unless a report of the same artifact that began later was published
 * first, so an older answer never replaces a newer one. A newer read that ends without an answer,
 * as a selection the person moved past does, never holds back an older one.
 */
class ReportOrder {
  private started = 0;
  private readonly latestStarted = new Map<string, number>();
  private readonly latestPublished = new Map<string, number>();
  private disposed = false;
  begin(id: string): ReportClaim {
    const sequence = ++this.started;
    this.latestStarted.set(id, sequence);
    const publishable = () => !this.disposed && (this.latestPublished.get(id) ?? 0) < sequence;
    return {
      latest: () => !this.disposed && this.latestStarted.get(id) === sequence,
      publishable,
      published: () => {
        if (publishable()) this.latestPublished.set(id, sequence);
      },
    };
  }
  dispose() {
    this.disposed = true;
  }
}

@Component({
  selector: "cedar-workspace-page",
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    ExplorerRows,
    Tooltip,
    ArtifactPreview,
    DownloadDialog,
    CdkDropList,
    ExplorerSelection,
    Toast,
    ResourceFilters,
    SortMenu,
    AppHeader,
    CloseOnFocusOut,
    TabList,
    DescriptionEditor,
    CopyButton,
    FormsModule,
    FriendlyDatePipe,
    RouterLink,
    ResourceDialog,
    FolderDeletionDialog,
    PermissionsDialog,
    VersionDiffDialog,
    Icon,
    TranslatePipe,
    StatusRegion,
    NgTemplateOutlet,
  ],
  templateUrl: "./workspace.html",
})
export class Workspace {
  private readonly tooltips = inject(TooltipController);
  protected readonly i18n = inject(I18n);
  readonly api = inject(Backend);
  private router = inject(Router);
  private route = inject(ActivatedRoute);
  private destroy = inject(DestroyRef);
  private host: ElementRef<HTMLElement> = inject(ElementRef);
  private injector = inject(Injector);
  private changeDetector = inject(ChangeDetectorRef);
  private titles = inject(PageTitles);
  readonly title = (r: Resource) => title(r, this.i18n.t("Common.Untitled"));
  readonly can = can;
  readonly resourceIcon = resourceIcon;
  readonly offeredInOpenView = offeredInOpenView;
  readonly versioned = versioned;
  readonly actions = (r: Resource) => actions(r, this.i18n);
  attribution(userId?: string, name?: string): string {
    if (this.isCurrentUser(userId))
      return this.i18n.t("Dashboard.ByYou");
    return name ? this.i18n.t("Dashboard.By", { name }) : "";
  }
  ownerName(r: Resource): string {
    return this.isCurrentUser(r.ownedBy)
      ? this.i18n.t("Dashboard.You")
      : r.ownedByUserName || "—";
  }
  private isCurrentUser(userId?: string): boolean {
    return !!userId && userId === this.api.profile?.["@id"];
  }
  /** A role as the server states it, translated when Workspace knows it. */
  role(r: Resource) {
    const role = r.currentUserPermissions?.role;
    return role ? this.i18n.known("Roles." + role, role) : "—";
  }
  /** The servers' language, for a role Workspace does not know and so shows as the server states it. */
  roleLanguage(r: Resource) {
    const role = r.currentUserPermissions?.role;
    return role && !this.i18n.known("Roles." + role, "") ? serverLanguage : null;
  }
  /** A version's publication status, translated when Workspace knows it. */
  status(v: Resource) {
    return statusText(v, this.i18n);
  }
  /** The servers' language, for a status Workspace does not know and so shows as the server states it. */
  statusLanguage(v: Resource) {
    return statusLanguage(v, this.i18n);
  }
  /**
   * The time listing dates are measured from. A clock moves it every minute, and each published
   * listing or report moves it too. A date later than this one reads as an absolute date, so an
   * item changed after the last tick would otherwise not read as just changed.
   */
  readonly now = signal(Date.now());
  readonly ready = signal(false);
  readonly loading = signal(false);
  readonly refreshing = signal(false);
  readonly error = signal("");
  private readonly serverText = inject(ServerText);
  /**
   * An error Workspace joined from several messages, such as the list of failed moves, in parts
   * that each keep their own language. It applies only while the error still shows that text.
   */
  private readonly joinedError = signal<{ text: string; parts: TextPart[] } | null>(null);
  /** The error in parts, each with the language of its text. */
  readonly errorParts = computed<TextPart[]>(() => {
    const error = this.error(),
      joined = this.joinedError();
    return joined?.text === error
      ? joined.parts
      : [{ text: error, lang: this.serverText.language(error) }];
  });
  readonly notice = signal("");
  /** A notice that a status region of its own already says, so the toast that shows it is silent. */
  readonly saidNotice = signal("");
  /** A notice of a change whose outcome is not known, which the toast shows as a warning. */
  readonly unfinishedNotice = signal<string | null>(null);
  /** Shows a repeated notice again, which the toast would otherwise leave as it was. */
  private readonly notices = new NoticeRepeater(this.notice);
  private notify(message: string) {
    this.notices.show(message);
  }
  /**
   * What the listing's live region says when a change of address brings another listing, as a
   * search, a filter, a sort, a page or a folder does: the count the footer shows, or that nothing
   * was found. The listing the page opens on goes unsaid, since the page itself says as much. So
   * does a reload after an action or a refresh, each of which reports its own outcome.
   */
  readonly announcement = signal("");
  readonly rows = signal<Resource[]>([]);
  readonly path = signal<Resource[]>([]);
  /** The folder whose breadcrumb `path` holds, so another page of that folder keeps it on screen. */
  private pathFolder: string | null = null;
  readonly currentFolder = signal<Resource | undefined>(undefined);
  /** The open folder, kept while its listing loads again so that its Permissions button stays in place. */
  private readonly openFolder = linkedSignal<
    { read: Resource | undefined; id: string; failed: boolean },
    Resource | undefined
  >({
    source: () => ({ read: this.currentFolder(), id: this._folder(), failed: this.listingFailed() }),
    computation: ({ read, id, failed }, before) =>
      read ?? (!failed && before?.value?.["@id"] === id ? before.value : undefined),
  });
  /** The open folder, when its Permissions can be opened. A Home folder is never shared, so its own say nothing. */
  get sharedFolder() {
    const folder = this.openFolder();
    const home = folder?.["@id"] === this.api.profile.homeFolderId;
    return this.folderListing && !home && can(folder, "readResource") ? folder : undefined;
  }
  readonly grid = signal(true);
  readonly preview = signal<Resource | null>(null);
  readonly selectionIds = signal<string[]>([]);
  private pendingMoveSelection: string[] = [];
  readonly selectedIdSet = computed(() => new Set(this.selectionIds()));
  readonly selection = computed(() => {
    const ids = this.selectedIdSet();
    return ids.size ? this.rows().filter((r) => ids.has(r["@id"])) : [];
  });
  /** The row that last held focus, itself or in one of its controls. */
  readonly focusedRow = signal("");
  /**
   * The row Tab enters the listing at, which is a grid and so one Tab stop: the row that last held
   * focus, else the first selected row, else the first row. The arrow keys move between rows.
   */
  readonly tabStop = computed(() => {
    const rows = this.rows();
    if (!rows.length) return "";
    const focused = this.focusedRow();
    if (this.rowIdSet().has(focused)) return focused;
    const selected = this.selectedIdSet();
    if (selected.size) {
      const match = rows.find((r) => selected.has(r["@id"]));
      if (match) return match["@id"];
    }
    return rows[0]!["@id"];
  });
  /** A control inside a row takes Tab only in the row Tab enters the listing at. */
  rowControlTabindex(r: Resource): -1 | null {
    return this.tabStop() === r["@id"] ? null : -1;
  }
  /**
   * Make the row that took focus the Tab stop. The row's controls take Tab at once, so a Tab
   * pressed before the next render reaches them rather than leaving the listing.
   */
  rowFocused(id: string) {
    if (this.focusedRow() === id) return;
    this.focusedRow.set(id);
    this.changeDetector.detectChanges();
  }
  readonly moving = signal(false);
  /** The items Ctrl+X cut, which the next paste moves. The listing dims them until then. */
  readonly cutItems = signal<Resource[]>([]);
  readonly cutIds = computed(() => new Set(this.cutItems().map((r) => r["@id"])));
  /** Takes deleted items out of the cut, so a later paste does not try to move them. */
  forgetCut(ids: Iterable<string>) {
    const deleted = new Set(ids);
    if (this.cutItems().some((r) => deleted.has(r["@id"])))
      this.cutItems.update((items) => items.filter((r) => !deleted.has(r["@id"])));
  }
  openSelectionDeletion(event: Event) {
    this.reviewDeletion(this.selection(), event.currentTarget as HTMLElement);
  }
  private reviewDeletion(resources: Resource[], trigger: HTMLElement | null) {
    trigger?.focus();
    this.deletionSelection.set([...resources]);
  }
  readonly deletionSelection = signal<Resource[] | null>(null);
  readonly deleteDrop = signal(false);
  readonly dropTarget = signal("");
  readonly dragging = signal<Resource[]>([]);
  readonly validDropIds = computed(
    () => {
      const dragging = this.dragging();
      if (!dragging.length || !dragging.every((r) => can(r, "moveResource")))
        return emptyStringSet;
      const pathIds = new Set(this.path().map((p) => p["@id"]));
      return new Set(
        [...this.rows(), ...this.path()]
          .filter(
            (target) =>
              target["@id"] !== this.folder &&
              validMoveShape(dragging, target) &&
              (can(target, "moveIntoFolder") || pathIds.has(target["@id"])),
          )
          .map((target) => target["@id"]),
      );
    },
    { equal: sameStringSet },
  );
  readonly dropName = computed(() => {
    this.i18n.version();
    const target = [...this.rows(), ...this.path()].find(r => r["@id"] === this.dropTarget());
    return target ? this.title(target) : "";
  });
  readonly movedTarget = signal("");
  private movedTimer?: ReturnType<typeof setTimeout>;
  private moves = inject(ResourceMoves);
  readonly canMoveSelection = computed(
    () =>
      this.selection().length > 0 &&
      this.selection().every((r) => can(r, "moveResource")),
  );
  private readonly rowIdSet = computed(
    () => new Set(this.rows().map((r) => r["@id"])),
    { equal: sameStringSet },
  );
  readonly loadingOrMoving = computed(() => this.loading() || this.moving());
  readonly canDragSelection = computed(
    () =>
      this.selection().length > 0 &&
      this.selection().every(
        (item) => can(item, "moveResource") || can(item, "deleteResource"),
      ),
  );
  canDrag(r: Resource) {
    return this.selectedIdSet().has(r["@id"])
      ? this.canDragSelection()
      : can(r, "moveResource") || can(r, "deleteResource");
  }
  readonly selected = signal<Resource | undefined>(undefined);
  /** The selected artifact's categories, each named by its path. Details lists them and changes none. */
  readonly categories = computed(() =>
    categoryLabels(this.selected()?.categories ?? [], this.i18n.language),
  );
  readonly vcDetails = signal<{ datatype: string; ruleSummary: string } | null>(null);
  /**
   * The selected value constraint's stored datatype, such as `iri` for coded terms. It is undefined
   * while the document loads, and null when the document could not be read or names none.
   */
  readonly vcDatatype = signal<string | null | undefined>(undefined);
  readonly vcReferences = signal<{
    totalCount: number;
    restrictedCount: number;
    references: Resource[];
  } | null>(null);
  readonly instances = signal<Resource[]>([]);
  readonly instanceTotal = signal(0);
  /** Whether the search for the selected template's instances has answered. */
  readonly instancesLoaded = signal(false);
  readonly total = signal(0);
  readonly offset = signal(0);
  /**
   * Where the rows on screen begin. The offset moves to the page asked for as soon as it is asked
   * for, so the footer would state that page's range over the previous page's rows while it loads.
   */
  readonly shownOffset = signal(0);
  /** Whether the listing on screen failed to load, so nothing is known of what the folder holds. */
  readonly listingFailed = signal(false);
  readonly left = signal(true);
  private readonly viewportWidth = signal(window.innerWidth);
  private readonly informationPreference = signal<boolean | null>(null);
  readonly right = computed(() => this.informationPreference() ??
    (!!this.selected() || this.viewportWidth() <= 760 || this.viewportWidth() > 1100));

  toggleInformation(): void {
    const opening = !this.right();
    const selectedId = this.selected()?.["@id"] ?? this.selectionIds()[0];
    this.informationPreference.set(opening);
    if (this.viewportWidth() > 760) return;
    afterNextRender(() => {
      if (this.viewportWidth() > 760 || this.right() !== opening) return;
      const host = this.host.nativeElement;
      const target = opening
        ? host.querySelector<HTMLElement>("#workspace-information")
        : (selectedId
            ? host.querySelector<HTMLElement>(`[data-resource-id="${CSS.escape(selectedId)}"]`)
            : null) ?? host.querySelector<HTMLElement>("main");
      target?.focus({ preventScroll: true });
      target?.scrollIntoView({ block: "start" });
    }, { injector: this.injector });
  }
  /**
   * The dialog open over the listing. `folder` is the folder shown when it opened, which a new folder
   * is created in, whatever the listing shows by the time it is saved. `from` says which button opened
   * Permissions, the open folder's or the Information panel's, when no menu did.
   */
  readonly dialog = signal<{
    action: string;
    resource?: Resource;
    folder: string;
    from?: "folder" | "panel";
  } | null>(null);
  readonly menu = signal<string | null>(null);
  private readonly _tab = signal<InfoTab>("info");
  get tab(): InfoTab {
    return this._tab();
  }
  set tab(value: InfoTab) {
    this._tab.set(value);
  }
  /** The artifact whose Info panel stays in place, hidden, while another of its tabs is open. */
  infoKept = "";
  /** Open a tab other than Info. An Info panel open until now stays in place behind it. */
  openTab(r: Resource, tab: InfoTab) {
    if (this.tab === "info") this.infoKept = r["@id"];
    this.tab = tab;
  }
  private readonly _search = signal("");
  get search(): string {
    return this._search();
  }
  set search(value: string) {
    this._search.set(value);
  }
  private readonly _sort = signal("name");
  get sort(): string {
    return this._sort();
  }
  set sort(value: string) {
    this._sort.set(value);
  }
  private readonly _folder = signal("");
  get folder(): string {
    return this._folder();
  }
  set folder(value: string) {
    this._folder.set(value);
  }
  private readonly _params = signal(new URLSearchParams());
  private paramsKey = "";
  get params(): URLSearchParams {
    return this._params();
  }
  set params(value: URLSearchParams) {
    this.paramsKey = value.toString();
    this._params.set(value);
  }
  private readonly routeVersion = signal(0);
  // The listing the URL names, without the artifact to select in it or the tab to show
  // it on: dropping those parameters once applied must not load the listing again.
  private listingKey: string | null = null;
  // Whether the address has been read. Only the address the page opens on takes the saved preferences.
  private opened = false;
  private readonly savedListing = inject(SavedListing);
  // An artifact to select once the listing holds it, as an editor returning here names it,
  // and the Info panel tab it was left on.
  private reselect: string | null = null;
  private reselectTab: InfoTab = "info";
  readonly state = new OperationCoordinator<"listing" | "folder" | "detail" | "instances" | "menu" | "enrichment" | "move">();
  private listingGeneration = 0;
  private documentActive = true;
  private enrichmentAbort?: AbortController;
  // Detail, menus and background enrichment publish into the same resource state.
  private reports = new ReportOrder();
  constructor() {
    effect(() => {
      document.body.classList.toggle("explorer-dragging", this.dragging().length > 0);
      document.body.classList.toggle("explorer-can-drop", !!this.dropTarget() || this.deleteDrop());
    });
    const clock = setInterval(() => this.now.set(Date.now()), 60_000);
    this.router.events
      .pipe(takeUntilDestroyed(this.destroy))
      .subscribe((event) => {
        if (event instanceof NavigationStart) this.rememberSelection(event);
      });
    void this.start();
    this.destroy.onDestroy(() => {
      clearInterval(clock);
      clearTimeout(this.movedTimer);
      this.notices.cancel();
      this.tooltips.resume();
      document.body.classList.remove("explorer-dragging", "explorer-can-drop");
      this.stopTemplateActions();
      this.state.dispose();
      this.reports.dispose();
      this.titles.name(null);
    });
  }
  async start() {
    try {
      if (!(await this.api.init()) || !this.state.active) return;
      this.ready.set(true);
      this.route.fragment
        .pipe(takeUntilDestroyed(this.destroy))
        .subscribe(() => this.routeVersion.update((v) => v + 1));
      this.route.queryParamMap
        .pipe(takeUntilDestroyed(this.destroy))
        .subscribe((map) => {
          if (!this.opened) {
            this.opened = true;
            // An address that names no listing preference has come from elsewhere, and opens with the
            // ones the profile keeps.
            if (!preferenceParams.some((key) => map.has(key))) {
              void this.router.navigate([], {
                relativeTo: this.route,
                queryParams: preferenceQuery(this.savedListing.current() ?? defaultPreferences()),
                queryParamsHandling: "merge",
                replaceUrl: true,
              });
              return;
            }
          }
          const nextParams = new URLSearchParams();
          this.pendingPreferences = undefined;
          // The view changes how the listing is shown, not what it holds, so it is not part of its key.
          this.grid.set(map.get(VIEW_PARAM) !== "list");
          map.keys
            .filter((key) => ![SELECTED_PARAM, TAB_PARAM, VIEW_PARAM].includes(key))
            .forEach((key) => nextParams.set(key, map.get(key)!));
          this.params = nextParams;
          this.routeVersion.update((v) => v + 1);
          const selected = map.get(SELECTED_PARAM);
          if (selected) {
            this.reselect = resourceIri(selected, this.api.profile.homeFolderId);
            this.reselectTab = infoTab(map.get(TAB_PARAM));
          }
          const listingKey = nextParams.toString();
          if (listingKey === this.listingKey && !selected) return;
          const announce = this.listingKey !== null && listingKey !== this.listingKey;
          this.listingKey = listingKey;
          this.search = map.get("search") || "";
          this.folder = resourceIri(map.get("folderId") || this.api.profile.homeFolderId, this.api.profile.homeFolderId);
          this.sort = listingSort(map.get("sort"));
          const offset = Number(map.get("offset") || 0);
          this.offset.set(
            Number.isSafeInteger(offset) && offset >= 0
              ? Math.floor(offset / 50) * 50
              : 0,
          );
          void this.load(false, announce);
        });
    } catch (e) {
      this.fail(e);
    }
  }
  fail(e: unknown) {
    this.error.set(e instanceof Error ? e.message : String(e));
  }
  /** The control focus came from to the error's dismiss button, which gets it back on dismissal. */
  errorOrigin: EventTarget | null = null;
  dismissError() {
    this.error.set("");
    if (this.errorOrigin instanceof HTMLElement && this.errorOrigin.isConnected) this.errorOrigin.focus();
    this.errorOrigin = null;
  }
  async load(refresh = false, announce = false) {
    if (!this.state.active) return;
    if (!refresh) this.pendingMoveSelection = [];
    this.listingGeneration++;
    this.stopTemplateActions();
    this.reports.dispose();
    this.reports = new ReportOrder();
    clearTimeout(this.movedTimer);
    this.movedTarget.set("");
    const operation = this.state.begin("listing", ["folder", "detail", "instances", "menu", "enrichment"]);
    const focused = document.activeElement;
    this.loading.set(true);
    this.refreshing.set(refresh);
    this.announcement.set("");
    this.error.set("");
    // An item about to be selected again stays in the panel, with any description typed there.
    if (this.reselect === null || this.selected()?.["@id"] !== this.reselect) this.selected.set(undefined);
    this.selectionIds.set([]);
    this.currentFolder.set(undefined);
    this.instances.set([]);
    this.instanceTotal.set(0);
    this.instancesLoaded.set(false);
    // Another page, sort or filter of the same folder keeps its breadcrumb while the page loads,
    // since the location has not changed. Any other listing clears it.
    const folder = this.folderListing ? this.folder : null;
    if (!refresh && (folder === null || folder !== this.pathFolder)) {
      this.path.set([]);
      this.pathFolder = null;
    }
    this.titles.name(this.pageName());
    this.menu.set(null);
    try {
      const { data } = await this.api.request<Listing>(
        listingPath(
          this.params,
          this.api.profile.homeFolderId,
          this.sort,
          this.offset(),
        ),
        "GET",
        undefined,
        undefined,
        operation.signal,
      );
      if (!operation.current()) return;
      if (!validListing(data)) throw new Error(this.i18n.t("Errors.InvalidListing"));
      this.now.set(Date.now());
      this.rows.set(data.resources);
      this.total.set(data.totalCount);
      this.shownOffset.set(this.offset());
      this.listingFailed.set(false);
      if (announce)
        this.announcement.set(data.resources.length ? this.displaying() : this.i18n.t("Dashboard.NoItems"));
      this.path.set(data.pathInfo || []);
      this.pathFolder = folder;
      this.titles.name(this.pageName());
      void this.loadFolder();
      // Listings omit lifecycle actions. Enrich template links without blocking the table.
      void this.loadTemplateActions(data.resources);
      this.restoreSelection();
      if (refresh && this.pendingMoveSelection.length) {
        this.reselectFailedMoves(this.pendingMoveSelection);
        this.pendingMoveSelection = [];
      }
      operation.finish();
    } catch (e) {
      operation.fail(e);
      if (operation.current()) {
        this.selected.set(undefined);
        if (!refresh) {
          this.rows.set([]);
          this.total.set(0);
          this.listingFailed.set(true);
        }
        else if (this.pendingMoveSelection.length) {
          this.reselectFailedMoves(this.pendingMoveSelection);
        }
        this.fail(e);
      }
    } finally {
      if (operation.current()) {
        this.loading.set(false);
        this.refreshing.set(false);
        this.restoreFocus(focused);
      }
    }
  }
  /**
   * Where focus goes when drawing the next listing loses it, if not back to the control that had it
   * when the listing began loading.
   */
  private refocus: (() => HTMLElement | null | undefined) | null = null;
  /**
   * Return focus that loading and drawing a listing took from the page. Loading disables Refresh and
   * the page buttons, which takes focus from the one pressed, and a new listing can remove the row
   * that had it. Focus goes back to the control that had it when that is still there and enabled,
   * and otherwise where `refocus` says. Focus the person has since moved stays where they put it.
   */
  private restoreFocus(focused: Element | null) {
    const fallback = this.refocus;
    this.refocus = null;
    returnFocus(focused, fallback, this.injector);
  }
  /**
   * After an action on `resources` that can remove their rows, focus lost with them goes to the row
   * now in the place of the first, to the last row when none follows, and to Refresh when no row is
   * left.
   */
  private refocusInPlaceOf(resources: Resource[]) {
    const ids = resources.map((r) => r["@id"]);
    const index = this.rows().findIndex((r) => ids.includes(r["@id"]));
    if (index < 0) return;
    this.refocus = () => {
      const rows = this.host.nativeElement.querySelectorAll<HTMLElement>(".explorer-item");
      return rows[Math.min(index, rows.length - 1)] ?? this.refreshButton();
    };
  }
  private refreshButton() {
    return this.host.nativeElement.querySelector<HTMLElement>(".refresh-listing");
  }
  /**
   * The name the page title gives this listing, which is what the breadcrumb shows: the search,
   * the shared or community view, or the folder it marks as current. The home folder is Home, as
   * the navigation calls it. Another folder's name arrives with its listing, and until then the
   * page has no name of its own.
   */
  private pageName(): string | null {
    const t = this.i18n.t.bind(this.i18n);
    if (this.params.has("search"))
      return t("Dashboard.SearchResults", { query: this.params.get("search") });
    if (this.params.has("sharing"))
      return t(this.params.get("sharing") === "shared-with-me" ? "Dashboard.SharedWithMe" : "Dashboard.SharedWithEveryone");
    if (this.params.has("viewMode")) return t("Dashboard.CommunityFolders");
    if (this.folder === this.api.profile.homeFolderId) return t("Common.Home");
    const folder = this.path().at(-1);
    if (!folder) return null;
    return this.title(folder) === "/" ? t("Common.All") : this.title(folder);
  }
  /**
   * Select again the artifact an editor was opened on, once the listing holds it.
   *
   * Opening an artifact leaves the dashboard for an editor, and coming back loaded a
   * fresh listing with nothing selected. The editor returns to the address it was
   * given, which names the artifact and the Info panel tab it was left on; both
   * parameters are dropped once applied, so a reload or a later return does not
   * select it again.
   */
  private restoreSelection() {
    const id = this.reselect;
    if (id === null) return;
    const tab = this.reselectTab;
    this.reselect = null;
    this.reselectTab = "info";
    const r = this.rows().find((row) => row["@id"] === id);
    if (r) {
      void this.select(r, tab);
      afterNextRender(
        () =>
          this.host.nativeElement
            .querySelector(`[data-resource-id="${CSS.escape(id)}"]`)
            ?.scrollIntoView({ block: "nearest" }),
        { injector: this.injector },
      );
    } else this.selected.set(undefined);
    void this.router.navigate([], {
      relativeTo: this.route,
      queryParams: { [SELECTED_PARAM]: null, [TAB_PARAM]: null },
      queryParamsHandling: "merge",
      replaceUrl: true,
    });
  }
  private returnBase?: {
    key: string;
    originAndPath: string;
    hash: string;
    params: string[];
    tab?: InfoTab;
    affix?: ReturnAffix;
  };
  private getReturnBase() {
    // The query is edited as text: URLSearchParams would re-encode every other
    // parameter, so the way back would no longer be the address the router wrote.
    const url = new URL(location.href);
    const originAndPath = url.origin + url.pathname;
    const hash = url.hash;
    const params = url.search
      .slice(1)
      .split("&")
      .filter(
        (param) =>
          param &&
          ![SELECTED_PARAM, TAB_PARAM].includes(param.split("=", 1)[0] ?? ""),
      );
    const key = `${originAndPath}?${params.join("&")}${hash}`;
    if (this.returnBase?.key !== key) {
      this.returnBase = { key, originAndPath, hash, params };
    }
    return this.returnBase;
  }
  currentReturnAffix(): ReturnAffix {
    this.routeVersion();
    const tab = this.tab;
    const base = this.getReturnBase();
    if (!base.affix || base.tab !== tab) {
      const joined = base.params.join("&");
      base.tab = tab;
      base.affix = {
        prefix:
          base.originAndPath +
          "?" +
          (joined ? joined + "&" : "") +
          SELECTED_PARAM +
          "=",
        suffix: (tab !== "info" ? "&" + TAB_PARAM + "=" + tab : "") + base.hash,
      };
    }
    return base.affix;
  }
  /**
   * Where an editor opened from here returns to: this listing, naming the artifact to
   * select again. That is the one opened when the listing shows it, and otherwise the
   * one selected now, as when a link in the Info panel opens an artifact kept elsewhere.
   * The Info panel comes back on the tab it was left on.
   */
  private returnHere(opened?: Resource) {
    const listed =
      opened && this.rowIdSet().has(opened["@id"]) ? opened : undefined;
    if (listed) {
      const affix = this.currentReturnAffix();
      return (
        affix.prefix +
        encodeURIComponent(resourceSelector(listed["@id"])) +
        affix.suffix
      );
    }
    const selection = this.selection();
    const keep = selection.length === 1 ? selection[0] : undefined;
    const base = this.getReturnBase();
    const params = keep
      ? [
          ...base.params,
          SELECTED_PARAM + "=" + encodeURIComponent(resourceSelector(keep["@id"])),
          ...(this.tab !== "info" ? [TAB_PARAM + "=" + this.tab] : []),
        ]
      : base.params;
    const query = params.join("&");
    return (
      base.originAndPath +
      (query ? "?" + query : "") +
      base.hash
    );
  }
  /**
   * Name the selected artifact in the history entry a link inside the Workspace leaves.
   *
   * Opening a folder from the Info panel, or following any other link inside the Workspace,
   * adds a history entry, and Back loaded the listing again with nothing selected. The entry
   * left behind now names the selection, as an editor's way back does, so Back selects it
   * again. A navigation that replaces the entry changes nothing. Neither does one that Back
   * or Forward starts, because the browser has already moved to another entry.
   */
  private rememberSelection(event: NavigationStart) {
    if (event.navigationTrigger !== "imperative" || this.router.currentNavigation()?.extras.replaceUrl) return;
    const here = this.returnHere();
    if (here !== location.href) history.replaceState(history.state, "", here);
    leaveListing(here);
  }
  private async loadFolder() {
    const operation = this.state.begin("folder");
    try {
      const { data } = await this.api.request<Resource>(
        "/folders/" + encodeURIComponent(resourcePathId(this.folder)),
        "GET",
        undefined,
        undefined,
        operation.signal,
      );
      if (!operation.current()) return;
      this.checkReport({ "@id": this.folder, resourceType: "folder" }, data);
      this.currentFolder.set(data);
      operation.finish();
    } catch (e) {
      operation.fail(e);
      if (operation.current()) this.fail(e);
    }
  }
  @HostListener("window:beforeunload") cancelDepartingTemplateActions() {
    // WebKit can tear down fetches before pagehide. Retire the background batch
    // while its network context is still alive, without changing navigation.
    this.stopTemplateActions();
  }
  @HostListener("window:pagehide") suspendTemplateActions() {
    leaveListing(this.returnHere());
    this.documentActive = false;
    this.stopTemplateActions();
  }
  @HostListener("window:pageshow", ["$event"]) resumeTemplateActions(event: PageTransitionEvent) {
    this.documentActive = true;
    // A bfcache return preserves the listing, selection and focus. Only its interrupted
    // background enrichment needs to restart; a new document follows normal startup.
    if (event.persisted) void this.loadTemplateActions(this.rows());
  }
  private stopTemplateActions() {
    this.state.cancel("enrichment");
    this.enrichmentAbort?.abort();
    this.enrichmentAbort = undefined;
  }
  private async loadTemplateActions(resources: Resource[]) {
    this.stopTemplateActions();
    if (!this.documentActive || !this.state.active) return;
    const controller = new AbortController();
    this.enrichmentAbort = controller;
    const operation = this.state.begin("enrichment");
    const templates = resources.filter((r) => r.resourceType === "template");
    // Claim the whole background batch now, so a report the person asks for later is newer.
    const claims = templates.map((resource) => ({ resource, owner: this.reports.begin(resource["@id"]) }));
    for (let i = 0; i < claims.length; i += 4) {
      if (!operation.current()) return;
      const batch = claims.slice(i, i + 4);
      const reports = await Promise.allSettled(
        batch.map(({ resource, owner }) =>
          owner.publishable() ? this.api.report(resource, controller.signal) : Promise.resolve(null)),
      );
      if (!operation.current()) return;
      const updates = new Map<string, Resource>();
      for (const [index, report] of reports.entries()) {
        const claim = batch[index];
        if (claim?.owner.publishable() && report.status === "fulfilled" && report.value) {
          try {
            this.checkReport(claim.resource, report.value.data);
            updates.set(claim.resource["@id"], report.value.data);
            claim.owner.published();
          } catch (e) {
            if (updates.size) this.publishReports(updates);
            operation.fail(e);
            this.fail(e);
            return;
          }
        }
      }
      if (updates.size) this.publishReports(updates);
      // WebKit can reject in-flight fetches before pagehide arrives. A transport failure
      // ends this background batch: starting another in the departing document produces
      // spurious CORS errors. An ordinary HTTP refusal concerns one item, so it does not
      // stop the other reports. Refresh or a bfcache return starts fresh enrichment.
      const interrupted = reports.find((report) =>
        report.status === "rejected" && report.reason instanceof HttpError && report.reason.status === 0);
      if (interrupted?.status === "rejected") {
        operation.fail(interrupted.reason);
        return;
      }
    }
    operation.finish();
  }
  private menuTrigger: HTMLElement | null = null;
  menuTop = signal(8);
  menuLeft = signal(8);
  @HostListener("document:click", ["$event"]) dismissMenu(event: MouseEvent) {
    const target = event.target as Element;
    if (!target.closest(".row-actions")) this.menu.set(null);
    document
      .querySelectorAll<HTMLDetailsElement>(".new-menu[open]")
      .forEach((menu) => {
        if (!menu.contains(target)) menu.open = false;
      });
  }
  /** Close the artifact menu when focus leaves it and the button that opened it. */
  @HostListener("focusout", ["$event"]) leaveMenu(event: FocusEvent) {
    if (
      this.menu() &&
      focusLeaves(
        event,
        this.host.nativeElement.querySelector(".resource-menu"),
        this.menuTrigger,
      )
    )
      this.menu.set(null);
  }
  @HostListener("window:resize") resized() {
    this.viewportWidth.set(window.innerWidth);
    this.closeMenus(false);
  }
  @HostListener("document:keydown.escape") escapeMenu() {
    this.closeMenus(true);
  }
  /**
   * Close the artifact menu and the New menu, whose places were measured for the window as it was.
   * Escape returns focus to the button that opened a menu. A resize does so only when focus was
   * inside the menu, which would otherwise leave it on the page, and leaves it anywhere else alone.
   * Other disclosures, such as a deletion dialog's inventory, stay as the person left them, and the
   * header closes its own menus.
   */
  private closeMenus(escape: boolean) {
    const active = document.activeElement;
    const rowMenu = this.host.nativeElement.querySelector(".resource-menu");
    if (this.menu() && (escape || rowMenu?.contains(active))) this.menuTrigger?.focus();
    this.menu.set(null);
    this.host.nativeElement
      .querySelectorAll<HTMLDetailsElement>(".new-menu[open]")
      .forEach((menu) => {
        const inside = menu.contains(active);
        menu.open = false;
        if (escape || inside) menu.querySelector<HTMLElement>("summary")?.focus();
      });
  }
  menuKey(event: KeyboardEvent) {
    const keys = ["ArrowDown", "ArrowUp", "Home", "End"];
    if (!keys.includes(event.key)) return;
    event.preventDefault();
    const buttons = [
      ...this.host.nativeElement.querySelectorAll<HTMLButtonElement>(
        ".resource-menu button:not(:disabled)",
      ),
    ];
    const index = buttons.indexOf(document.activeElement as HTMLButtonElement);
    const next =
      event.key === "Home"
        ? 0
        : event.key === "End"
          ? buttons.length - 1
          : (index + (event.key === "ArrowDown" ? 1 : -1) + buttons.length) %
            buttons.length;
    buttons[next]?.focus();
  }
  /**
   * Select again the items whose move failed and that the listing shows. One such item is selected
   * as a click selects it, so its details fill the panel beside its highlighted row. The error that
   * lists the failed moves stays.
   */
  private reselectFailedMoves(ids: string[]) {
    const shown = ids.filter((id) => this.rows().some((r) => r["@id"] === id));
    const row = shown.length === 1 ? this.rows().find((r) => r["@id"] === shown[0]) : undefined;
    if (row) void this.select(row, undefined, true);
    else this.selectionIds.set(shown);
  }
  /**
   * Select one artifact and show its details. Selecting clears the error on screen, unless
   * `keepError` asks to keep it, and then a failure to read the details does not replace it.
   */
  async select(r: Resource, tab?: InfoTab, keepError = false) {
    if (!this.state.active) return;
    // Selecting the artifact the panel already shows, as the first click of a double-click does, keeps
    // its tab. Another artifact starts on Details unless a return names its tab.
    tab ??= this.selected()?.["@id"] === r["@id"] ? this.tab : "info";
    const operation = this.state.begin("detail", ["instances"]);
    const owner = this.reports.begin(r["@id"]);
    if (!keepError) this.error.set("");
    this.selectionIds.set([r["@id"]]);
    this.selected.set(r);
    this.instances.set([]);
    this.instanceTotal.set(0);
    this.instancesLoaded.set(false);
    this.vcDetails.set(null);
    this.vcDatatype.set(undefined);
    this.vcReferences.set(null);
    // Only an artifact with versions has the Version tab.
    this.tab = tab === "version" && versioned(r) ? tab : "info";
    try {
      const { data } = await this.api.report(r, operation.signal);
      if (operation.current()) {
        if (owner.publishable()) {
          this.checkReport(r, data);
          this.publishReport(r, data);
          owner.published();
        }
        if (r.resourceType === "template") void this.loadInstances(r);
        if (r.resourceType === "value-constraint") void this.loadValueConstraintDetails(r);
      }
      operation.finish();
    } catch (e) {
      operation.fail(e);
      if (operation.current() && owner.latest() && !(keepError && this.error())) this.fail(e);
    }
  }
  setSelection(ids: string[]) {
    if (this.moving()) return;
    this.selectionIds.set(ids);
    if (ids.length === 1) {
      const r = this.rows().find((r) => r["@id"] === ids[0]);
      if (r) void this.select(r);
    } else {
      this.state.cancel("detail", "instances");
      this.selected.set(undefined);
      this.instances.set([]);
      this.instanceTotal.set(0);
      this.instancesLoaded.set(false);
      this.vcDetails.set(null);
      this.vcReferences.set(null);
    }
  }
  doubleClickItem(r: Resource, event: MouseEvent) {
    const target = event.target as Element;
    if (this.loading() || this.moving() || target.closest("a,button,input,.row-actions")) return;
    if (this.grid() || r.resourceType === "folder" || target === event.currentTarget)
      this.openItem(r["@id"]);
  }
  openItem(id: string) {
    const r = this.rows().find((r) => r["@id"] === id);
    if (r) void this.act("open", r);
  }
  startDrag(r: Resource, event?: CdkDragStart) {
    // CDK keeps the dragged row in the document, transparent and off screen, and moves it out of its
    // table while a placeholder holds its place. Out of the table it is a row with no table, so it
    // leaves the accessibility tree until the drag ends.
    if (event) event.source.element.nativeElement.inert = true;
    this.deleteDrop.set(false);
    this.dropTarget.set("");
    this.tooltips.suspend();
    this.menu.set(null);
    if (!this.selectionIds().includes(r["@id"])) this.setSelection([r["@id"]]);
    clearTimeout(this.movedTimer);
    this.movedTarget.set("");
    this.dragging.set([...this.selection()]);
  }
  dragMove(event: CdkDragMove) {
    // CDK reports the pointer in viewport coordinates, which elementFromPoint takes as they are.
    const element = document
      .elementFromPoint(event.pointerPosition.x, event.pointerPosition.y)
      ?.closest<HTMLElement>("[data-drop-id], .selection-delete");
    const deleteTarget = !!element?.matches(".selection-delete:not(:disabled)") && this.dragging().length > 0;
    this.deleteDrop.set(deleteTarget);
    const id = element?.dataset["dropId"];
    this.dropTarget.set(id && this.validDropIds().has(id) ? id : "");
  }
  endDrag(event: CdkDragEnd, explorer: ExplorerSelection) {
    const target = this.dropTarget(),
      deleting = this.deleteDrop(),
      resources = this.dragging();
    this.deleteDrop.set(false);
    this.dropTarget.set("");
    this.dragging.set([]);
    event.source.element.nativeElement.inert = false;
    event.source.reset();
    explorer.ignoreClick();
    this.tooltips.resume();
    if (deleting) this.reviewDeletion(resources, this.host.nativeElement.querySelector(".selection-delete"));
    else if (target) void this.moveItems(resources, target);
  }
  cutSelection() {
    if (this.canMoveSelection()) this.cutItems.set([...this.selection()]);
  }
  async moveItems(resources: Resource[], target: string) {
    if (!this.state.active || this.moving() || !resources.length) return;
    const operation = this.state.begin("move");
    let generation = this.listingGeneration;
    const current = () => operation.current() && generation === this.listingGeneration;
    this.moving.set(true);
    this.error.set("");
    try {
      const result = await this.moves.move(resources, target);
      // An item that moved is no longer cut, wherever the person has gone since.
      this.cutItems.update((items) =>
        items.filter((r) => !result.moved.includes(r["@id"])),
      );
      if (!current()) return;
      this.pendingMoveSelection = result.failed.map(f => f.resource["@id"]);
      const reload = this.load(true);
      generation = this.listingGeneration;
      await reload;
      if (!current()) return;
      if (result.moved.length) {
        clearTimeout(this.movedTimer);
        this.movedTarget.set(target);
        this.movedTimer = setTimeout(() => {
          if (current()) this.movedTarget.set("");
        }, 1600);
      }
      // The refresh has selected again the items whose move failed. A move that moved nothing
      // reports only its failures.
      if (result.moved.length)
        this.notify(
          this.i18n.counted("Explorer.Moved", result.moved.length, {
            count: result.moved.length,
          }),
        );
      // The list names each artifact whose move failed and the message it failed with, which a
      // server may have written, and keeps each message in its own language.
      if (result.failed.length) {
        const previous = this.error();
        const parts: TextPart[] = previous ? [{ text: previous, lang: this.serverText.language(previous) }] : [];
        for (const f of result.failed) {
          if (parts.length) parts.push({ text: "; ", lang: null });
          parts.push(
            { text: this.title(f.resource) + ": ", lang: null },
            { text: f.message, lang: this.serverText.language(f.message) },
          );
        }
        const text = parts.map((part) => part.text).join("");
        this.joinedError.set({ text, parts });
        this.error.set(text);
      }
      operation.finish();
    } catch (e) {
      operation.fail(e);
      if (current()) this.fail(e);
    } finally {
      if (operation.current()) this.moving.set(false);
    }
  }
  /**
   * Whether the listing shows one folder's contents. Search results, shared items and community folders
   * show none, and `folder` then holds only the Home folder they fall back to.
   */
  get folderListing() {
    return !this.params.has("search") && !this.params.has("sharing") && !this.params.has("viewMode");
  }
  explorerKeys(event: KeyboardEvent) {
    const target = event.target as Element;
    if (target.closest("input,textarea,select")) return;
    // Escape cancels a cut, unless it closes a menu, a dialog or a help first.
    if (event.key === "Escape") {
      if (
        this.cutItems().length &&
        !target.closest("details,dialog") &&
        !document.querySelector('[role="tooltip"], .resource-menu')
      )
        this.cutItems.set([]);
      return;
    }
    if (!(event.metaKey || event.ctrlKey)) return;
    if (event.key.toLowerCase() === "x") {
      event.preventDefault();
      this.cutSelection();
    }
    if (
      event.key.toLowerCase() === "v" &&
      this.folderListing &&
      this.cutItems().length &&
      can(this.currentFolder(), "moveIntoFolder")
    ) {
      event.preventDefault();
      void this.moveItems(this.cutItems(), this.folder);
    }
  }
  private async loadInstances(r: Resource) {
    const operation = this.state.begin("instances");
    try {
      const { data } = await this.api.request<Listing>(
        "/search?is_based_on=" +
          encodeURIComponent(resourceSelector(r["@id"])) +
          "&limit=50&offset=0",
        "GET",
        undefined,
        undefined,
        operation.signal,
      );
      if (operation.current()) {
        if (!validListing(data)) throw new Error(this.i18n.t("Errors.InvalidListing"));
        this.instances.set(data.resources);
        this.instanceTotal.set(data.totalCount);
        this.instancesLoaded.set(true);
      }
      operation.finish();
    } catch (e) {
      operation.fail(e);
      if (operation.current()) this.fail(e);
    }
  }
  private async loadValueConstraintDetails(r: Resource) {
    const operation = this.state.begin("instances");
    const encodedId = encodeURIComponent(resourcePathId(r["@id"]));
    try {
      const [docRes, refRes] = await Promise.allSettled([
        this.api.request<Record<string, unknown>>(
          `/value-constraints/${encodedId}`,
          "GET",
          undefined,
          undefined,
          operation.signal,
        ),
        this.api.request<{
          totalCount?: number;
          restrictedCount?: number;
          references?: Resource[];
        }>(
          `/value-constraints/${encodedId}/references`,
          "GET",
          undefined,
          undefined,
          operation.signal,
        ),
      ]);
      if (!operation.current()) return;
      const rules =
        docRes.status === "fulfilled" ? docRes.value?.data?.["_valueConstraints"] : undefined;
      const datatype =
        rules && typeof rules === "object" && !Array.isArray(rules)
          ? (rules as Record<string, unknown>)["datatype"]
          : undefined;
      this.vcDatatype.set(typeof datatype === "string" && datatype ? datatype : null);
      if (docRes.status === "fulfilled" && docRes.value?.data) {
        const summary = this.summarizeValueConstraint(docRes.value.data);
        if (summary) this.vcDetails.set(summary);
      }
      if (refRes.status === "fulfilled" && refRes.value?.data) {
        const d = refRes.value.data;
        if (
          typeof d.totalCount === "number" &&
          typeof d.restrictedCount === "number" &&
          Array.isArray(d.references)
        ) {
          this.vcReferences.set({
            totalCount: d.totalCount,
            restrictedCount: d.restrictedCount,
            references: d.references,
          });
        }
      }
      operation.finish();
    } catch (e) {
      operation.fail(e);
    }
  }
  private summarizeValueConstraint(
    doc: Record<string, unknown>,
  ): { datatype: string; ruleSummary: string } | null {
    const vc = doc["_valueConstraints"];
    if (!vc || typeof vc !== "object" || Array.isArray(vc)) return null;
    const rules = vc as Record<string, unknown>;
    const rawDatatype = typeof rules["datatype"] === "string" ? rules["datatype"] : "";
    if (!rawDatatype) return null;
    const familyKey =
      rawDatatype === "iri"
        ? "iri"
        : rawDatatype === "xsd:string"
          ? "text"
          : rawDatatype === "xsd:date" || rawDatatype === "xsd:time" || rawDatatype === "xsd:dateTime"
            ? "temporal"
            : rawDatatype === "xsd:duration"
              ? "duration"
              : rawDatatype === "xsd:boolean"
                ? "boolean"
                : "numeric";
    const datatype = this.i18n.t(`Dashboard.ValueConstraintType.${familyKey}`);
    const parts: string[] = [];
    if (rawDatatype === "iri") {
      const count = Array.isArray(rules["values"])
        ? rules["values"].length
        : (Array.isArray(rules["ontologies"]) ? rules["ontologies"].length : 0) +
          (Array.isArray(rules["branches"]) ? rules["branches"].length : 0) +
          (Array.isArray(rules["classes"]) ? rules["classes"].length : 0) +
          (Array.isArray(rules["valueSets"]) ? rules["valueSets"].length : 0);
      if (count > 0) parts.push(this.i18n.counted("Dashboard.ControlledTermSources", count));
    } else if (rawDatatype === "xsd:string") {
      if (rules["minLength"] != null || rules["maxLength"] != null) {
        parts.push(`${rules["minLength"] ?? 0}–${rules["maxLength"] ?? "∞"}`);
      }
      if (typeof rules["regex"] === "string" && rules["regex"]) {
        parts.push(this.i18n.t("Dashboard.RulePattern"));
      }
    } else if (rawDatatype === "xsd:date" || rawDatatype === "xsd:time" || rawDatatype === "xsd:dateTime") {
      const gran =
        typeof rules["granularity"] === "string"
          ? rules["granularity"]
          : typeof rules["temporalGranularity"] === "string"
            ? rules["temporalGranularity"]
            : "";
      if (gran) parts.push(gran);
      if (rules["timezoneEnabled"] === true) parts.push(this.i18n.t("Dashboard.RuleTimezone"));
    } else if (rawDatatype === "xsd:duration") {
      if (rules["minValue"] != null || rules["maxValue"] != null) {
        parts.push(`${rules["minValue"] ?? "…"}–${rules["maxValue"] ?? "…"}`);
      }
    } else if (rawDatatype !== "xsd:boolean") {
      if (rules["minValue"] != null || rules["maxValue"] != null) {
        parts.push(`${rules["minValue"] ?? "−∞"}–${rules["maxValue"] ?? "∞"}`);
      }
      const unit =
        typeof rules["unit"] === "string" && rules["unit"]
          ? rules["unit"]
          : typeof rules["unitOfMeasure"] === "string" && rules["unitOfMeasure"]
            ? rules["unitOfMeasure"]
            : "";
      if (unit) parts.push(unit);
    }
    return { datatype, ruleSummary: parts.join(" · ") };
  }
  // The folders above a resource, outermost first. A path may end with the resource itself.
  location(r: Resource): Resource[] {
    return r.pathInfo?.filter((p) => p["@id"] !== r["@id"]) ?? [];
  }
  parent(r: Resource): Resource | undefined {
    return this.location(r).at(-1);
  }
  /** Whether the person can open a folder of a path. The server names the others too, such as All and Users. */
  opens(folder: Resource) {
    return folder.activeUserCanRead !== false;
  }
  copyId(value: string) {
    return this.copy(value, "Common.IdCopied");
  }
  copyLink(value: string) {
    return this.copy(value, "Common.LinkCopied");
  }
  private async copy(value: string, notice: string) {
    try {
      await navigator.clipboard.writeText(value);
      this.notify(this.i18n.t(notice));
    } catch (e) {
      this.fail(e);
    }
  }
  async toggleMenu(r: Resource, event: MouseEvent) {
    if (!this.state.active) return;
    if (this.menu() === r["@id"]) {
      this.state.cancel("menu");
      this.menu.set(null);
      return;
    }
    const operation = this.state.begin("menu");
    const owner = this.reports.begin(r["@id"]);
    this.menuTrigger = event.currentTarget as HTMLElement;
    const rect = this.menuTrigger.getBoundingClientRect();
    // The menu keeps the inset its style allows from each edge of the window.
    const inset =
      parseFloat(getComputedStyle(this.menuTrigger).getPropertyValue("--cedar-space-2")) || 0;
    this.menuLeft.set(
      Math.max(inset, Math.min(rect.right - 220, window.innerWidth - 220 - inset)),
    );
    this.menuTop.set(inset);
    this.menu.set(r["@id"]);
    afterNextRender(
      () => {
        if (!operation.current() || this.menu() !== r["@id"]) return;
        const menu =
          this.host.nativeElement.querySelector<HTMLElement>(".resource-menu");
        menu
          ?.querySelector<HTMLButtonElement>("button:not(:disabled)")
          ?.focus();
        if (menu)
          this.menuTop.set(
            Math.max(
              inset,
              Math.min(
                rect.bottom,
                window.innerHeight - menu.getBoundingClientRect().height - inset,
              ),
            ),
          );
      },
      { injector: this.injector },
    );
    try {
      const { data } = await this.api.report(r, operation.signal);
      if (!operation.current()) return;
      if (owner.publishable() && this.menu() === r["@id"]) {
        this.checkReport(r, data);
        this.publishReport(r, data);
        owner.published();
      }
      operation.finish();
    } catch (e) {
      operation.fail(e);
      if (operation.current() && owner.latest() && this.menu() === r["@id"]) this.fail(e);
    }
  }
  private navQueryCache?: {
    key: string;
    base: Record<string, string | null>;
    entries: Map<string, Record<string, string | null>>;
  };
  navigationQuery(destination: Record<string, string> = {}) {
    // The listing preferences go wherever a link inside the Workspace goes. Location, search and
    // paging do not.
    const baseKey = `${this.paramsKey}\0${this.grid() ? "g" : "l"}`;
    if (this.navQueryCache?.key !== baseKey) {
      this.navQueryCache = {
        key: baseKey,
        base: {
          ...preferenceQuery(this.preferences()),
        },
        entries: new Map(),
      };
    }
    const destKeys = Object.keys(destination);
    if (!destKeys.length) return this.navQueryCache.base;
    const destKey = JSON.stringify(destKeys.map((k) => [k, destination[k]]));
    let cached = this.navQueryCache.entries.get(destKey);
    if (!cached) {
      cached = { ...this.navQueryCache.base, ...destination };
      if (this.navQueryCache.entries.size >= 256) {
        const oldest = this.navQueryCache.entries.keys().next().value;
        if (oldest !== undefined) this.navQueryCache.entries.delete(oldest);
      }
      this.navQueryCache.entries.set(destKey, cached);
    }
    return cached;
  }
  private preferences(): ListingPreferences {
    return preferencesFromParams(this.params, this.grid());
  }
  private pendingPreferences?: ListingPreferences;
  /** Keep a preference the person has just chosen, with the others the address names. */
  private remember(change: Partial<ListingPreferences>) {
    const next = { ...(this.pendingPreferences ?? this.preferences()), ...change };
    this.pendingPreferences = next;
    this.savedListing.save(next);
  }
  setView(grid: boolean) {
    this.remember({ viewMode: grid ? "grid" : "list" });
    this.grid.set(grid);
    // A preference, not a place: switching views adds no history entry.
    void this.router.navigate([], {
      relativeTo: this.route,
      queryParamsHandling: "merge",
      queryParams: { [VIEW_PARAM]: grid ? null : "list" },
      replaceUrl: true,
    });
  }
  submitSearch(query = this.search) {
    const search = query.trim();
    this.search = search;
    const sharing = this.params.get("sharing");
    void this.router.navigate(["/dashboard"], {
      queryParams: this.navigationQuery({
        ...(sharing ? { sharing } : {}),
        ...(search ? { search } : sharing ? {} : { folderId: resourceSelector(this.folder) }),
      }),
    });
  }
  /**
   * The query of the link that looks for the search on show among listed answers, or nothing when it
   * cannot. Only value constraints and fields list answers, so a filter on type does not go along.
   */
  readonly answerQuery = computed(() => {
    this.routeVersion();
    const search = answerSearch(this.params.get("search"));
    if (!search) return undefined;
    const sharing = this.params.get("sharing");
    const query = { ...this.navigationQuery({ ...(sharing ? { sharing } : {}), search }) };
    delete query["resource_types"];
    return query;
  });
  /** The answer search has no such link, so the one followed goes and hands its focus to Refresh. */
  followAnswerLink() {
    this.refocus = () => this.refreshButton();
  }
  private cachedFilters?: { key: string; value: ListingFilters };
  get filters(): ListingFilters {
    const key = this.paramsKey;
    if (this.cachedFilters?.key !== key)
      this.cachedFilters = { key, value: filtersFromParams(this.params) };
    return this.cachedFilters.value;
  }
  changeFilters(filters: ListingFilters) {
    this.remember(filterPreferences(filters));
    void this.router.navigate([], {
      relativeTo: this.route,
      queryParamsHandling: "merge",
      queryParams: filterQuery(filters),
    });
  }
  changeSort(field: string) {
    this.setSort(this.sort === field ? "-" + field : field);
  }
  setFoldersFirst(first: boolean) {
    this.remember({ foldersFirst: first });
    void this.router.navigate([], {
      relativeTo: this.route,
      queryParamsHandling: "merge",
      queryParams: { folders: first ? "first" : null, offset: null },
    });
  }
  get version() {
    return this.params.get("version") === "latest" ? "latest" : "all";
  }
  setVersion(version: string) {
    this.remember({ version: version === "latest" ? "latest" : "all" });
    void this.router.navigate([], {
      relativeTo: this.route,
      queryParamsHandling: "merge",
      queryParams: {
        version: version === "latest" ? "latest" : null,
        offset: null,
      },
    });
  }
  descriptionSaved(change: DescriptionChange) {
    if (!this.state.active) return;
    this.reports.begin(change["@id"]).published();
    this.publishReports(new Map([[change["@id"], change]]));
    // The description editor says this outcome in its own status region.
    this.saidNotice.set(this.i18n.t("Dashboard.DescriptionSaved"));
    this.notify(this.saidNotice());
  }
  private checkReport(expected: Resource, data: unknown) {
    if (!validResourceReport(data, expected)) throw new Error(this.i18n.t("Errors.InvalidResourceReport"));
  }
  private publishReport(resource: Resource, data: Resource) {
    this.publishReports(new Map([[resource["@id"], data]]));
  }
  private publishReports(updates: Map<string, Partial<Resource>>) {
    this.now.set(Date.now());
    const currentSelected = this.selected();
    const selectedUpdate = currentSelected
      ? updates.get(currentSelected["@id"])
      : undefined;
    if (selectedUpdate)
      this.selected.update((current) => ({ ...current!, ...selectedUpdate }));
    this.rows.update((rows) =>
      rows.map((row) => {
        const update = updates.get(row["@id"]);
        return update ? { ...row, ...update } : row;
      }),
    );
  }
  setSort(sort: string) {
    this.remember(sortPreferences(sort));
    void this.router.navigate([], {
      relativeTo: this.route,
      queryParamsHandling: "merge",
      queryParams: {
        sort,
        offset: null,
      },
    });
  }
  page(delta: number) {
    // A page button still disabled once the page is drawn, as Next is on the last page, hands focus
    // to the other one.
    this.refocus = () =>
      [...this.host.nativeElement.querySelectorAll<HTMLButtonElement>(".paging button")].find((button) => !button.disabled);
    void this.router.navigate([], {
      relativeTo: this.route,
      queryParamsHandling: "merge",
      queryParams: { offset: Math.max(0, this.offset() + delta * 50) },
    });
  }
  /** Which rows the page shows, as "Displaying 1–50 of 120". */
  displaying() {
    // A listing that failed to load has no range to state; the alert says why.
    if (this.listingFailed()) return "";
    const shown = this.rows().length;
    return this.i18n.t("Dashboard.Displaying", {
      first: shown ? this.shownOffset() + 1 : 0,
      last: shown ? this.shownOffset() + shown : 0,
      total: this.total(),
    });
  }
  /**
   * " · 0.0.1 · Published" after an artifact's name, from what the report says of it. The status is
   * a part of its own, so that a status Workspace does not know is marked with the servers' language.
   */
  versionAndStatus(v: Resource): TextPart[] {
    const status = this.status(v);
    return [
      { text: " · " + (v["pav:version"] || this.i18n.t("Dashboard.Unversioned")), lang: null },
      ...(status === "—" ? [] : [{ text: " · ", lang: null }, { text: status, lang: this.statusLanguage(v) }]),
    ];
  }
  /**
   * Whether the artifact is the newest of its versions.
   *
   * The version history settles it when the report includes one, so the Status line
   * and the Latest entry cannot disagree; without a history, the report's own flag does.
   */
  isLatest(r: Resource): boolean {
    if (!r["pav:version"]) return false;
    return r.versions?.length ? !this.latestVersion(r) : r.isLatestVersion !== false;
  }
  /** The newest version when it is not this one; the report lists versions newest first. */
  latestVersion(r: Resource): Resource | undefined {
    const latest = r.versions?.[0];
    return latest && latest["@id"] !== r["@id"] ? latest : undefined;
  }
  /** What everyone may do with the artifact, when it is shared with everyone. */
  everyoneAccess(r: Resource): string | null {
    if (r.everybodyPermission === "read") return "Dashboard.EveryoneCanView";
    if (r.everybodyPermission === "write") return "Dashboard.EveryoneCanEdit";
    return null;
  }
  /**
   * The versions older than this one, newest first.
   *
   * The report lists the whole version history, newest first and including this
   * version, so the previous ones are those after it.
   */
  previousVersions(r: Resource): Resource[] {
    const versions = r.versions ?? [];
    const here = versions.findIndex((v) => v["@id"] === r["@id"]);
    return here < 0 ? [] : versions.slice(here + 1);
  }
  /** The version after this one, which the latest has none of; the report lists versions newest first. */
  nextVersion(r: Resource): Resource | undefined {
    const versions = r.versions ?? [];
    const here = versions.findIndex((v) => v["@id"] === r["@id"]);
    return here > 0 ? versions[here - 1] : undefined;
  }
  /**
   * Whether the Version tab offers to compare a value constraint with another of its versions. The
   * server compares the terms coded value constraints admit, so the offer waits for the document and
   * is withheld from one known to hold another kind of value. One whose document could not be read
   * keeps the offer, and the dialog says so should the server refuse it.
   */
  comparisonOffered(r: Resource): boolean {
    const datatype = this.vcDatatype();
    return (
      r.resourceType === "value-constraint" &&
      (datatype === "iri" || datatype === null) &&
      comparableVersions(r).length > 0
    );
  }
  openComparison(r: Resource) {
    this.dialog.set({ action: "compare-versions", resource: r, folder: this.folder });
  }
  /** Whether the Info panel offers a preview of an artifact it names: one the user may read. */
  previewable(r: Resource): boolean {
    return (
      r.activeUserCanRead !== false &&
      r.resourceType !== "folder" &&
      Object.hasOwn(collections, r.resourceType)
    );
  }
  link(r: Resource, populate = false) {
    return resourceLink(
      r,
      this.api.config,
      this.folder,
      this.returnHere(r),
      populate,
    );
  }
  createLink(kind: string) {
    return (
      this.api.config.templateDesignerFrontend.replace(/\/$/, "") +
      "/" +
      kind +
      "/create?" +
      new URLSearchParams({
        folderId: resourceSelector(this.folder),
        returnTo: this.returnHere(),
      })
    );
  }
  openView(r: Resource) {
    return (
      this.api.config.openViewBase.replace(/\/$/, "") +
      "/" +
      collections[r.resourceType] +
      "/" +
      encodeURIComponent(resourcePathId(r["@id"]))
    );
  }
  // The resource's OpenView address, when a link to it is offered at all.
  publicLink(r: Resource): string | undefined {
    return offeredInOpenView(r) ? this.openView(r) : undefined;
  }
  // A DOI is a link only when it is a web address. Anything else, such as a bare DOI, a relative
  // path or a mailto: address, is shown as text.
  doiLink(r: Resource): string | undefined {
    return webAddress(r.doi);
  }
  async act(id: string, r: Resource) {
    this.menuTrigger?.focus();
    this.menu.set(null);
    this.error.set("");
    if (!this.actions(r).find((a) => a.id === id)?.enabled) return;
    try {
      if (id === "open" || id === "populate") {
        if (id === "populate" && r.resourceType === "value-constraint") return;
        if (r.resourceType === "folder")
          void this.router.navigate(["/dashboard"], {
            queryParams: this.navigationQuery({ folderId: resourceSelector(r["@id"]) }),
          });
        else location.assign(this.link(r, id === "populate"));
        return;
      }
      if (id === "openview") {
        window.open(this.openView(r), "_blank", "noopener,noreferrer");
        return;
      }
      this.dialog.set({ action: id, resource: r, folder: this.folder });
    } catch (e) {
      this.fail(e);
    }
  }
  openNew(action: string) {
    if (!can(this.currentFolder(), "createInFolder")) return;
    const menu = document.querySelector<HTMLDetailsElement>(".new-menu");
    // Closing the menu hides the item that has focus. The menu's own button, New, takes it first,
    // so the dialog hands focus back there when it closes.
    menu?.querySelector<HTMLElement>("summary")?.focus();
    menu?.removeAttribute("open");
    this.dialog.set({ action, folder: this.folder });
  }
  openPermissions(resource: Resource, from: "folder" | "panel") {
    this.error.set("");
    this.dialog.set({ action: "permissions", resource, folder: this.folder, from });
  }
  permissionsClosed(message?: string) {
    if (message) this.notify(message);
    const { resource, from } = this.dialog() ?? {};
    if (resource) this.refocusInPlaceOf([resource]);
    if (resource && from) {
      // The panel goes on showing the item, which reloading the listing would deselect.
      if (from === "panel") this.reselect = resource["@id"];
      const row = this.refocus;
      this.refocus = () =>
        this.host.nativeElement.querySelector<HTMLElement>(`.${from}-permissions`) ?? row?.() ?? this.refreshButton();
    }
    this.dialog.set(null);
    void this.load();
  }
  /**
   * Close a dialog whose action succeeded and reload the listing. The action concerned `resources`
   * when the selection bin deleted them, and the dialog's resource otherwise.
   */
  saved(resources?: Resource[]) {
    const dialog = this.dialog(),
      resource = dialog?.resource,
      deleted = !!resources || dialog?.action === "delete";
    if (dialog?.action === "delete" && resource) this.forgetCut([resource["@id"]]);
    this.refocusInPlaceOf(resources ?? (resource ? [resource] : []));
    this.dialog.set(null);
    this.notify(this.i18n.t(deleted ? "Common.Deleted" : "Common.Saved"));
    void this.load();
  }
}
