import { ChangeUnderWay } from "./change-under-way";
import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  ElementRef,
  HostListener,
  Injector,
  OnDestroy,
  OnInit,
  afterNextRender,
  computed,
  effect,
  inject,
  signal,
  viewChild,
} from "@angular/core";
import { takeUntilDestroyed } from "@angular/core/rxjs-interop";
import { FormsModule } from "@angular/forms";
import { ActivatedRoute, Router } from "@angular/router";
import { TranslatePipe } from "@ngx-translate/core";
import { nonempty, record, uniquePrincipals } from "./access-validation";
import { AppHeader } from "./app-header";
import { Backend, HttpError } from "./backend.service";
import {
  CategoryNode,
  categoryPath,
  findCategory,
  mayWith,
  searchCategories,
  searchReaches,
  validCategoryTree,
} from "./category";
import { CategoryAccess } from "./category-access";
import { CATEGORY_PARAM } from "./category-route";
import { categoryRefusal } from "./category-refusal";
import { CategoryTree } from "./category-tree";
import { Confirmation } from "./confirmation";
import { focusTakenFrom, returnFocus } from "./focus-return";
import { I18n } from "./i18n";
import { Icon } from "./icon";
import { listingAddress } from "./listing-return";
import { NoticeRepeater } from "./notice-repeater";
import type { Operation } from "./operation-coordinator";
import type { Principal } from "./permissions-dialog";
import { groupDirectory, principalPages } from "./principal-pages";
import { RevisionCoordinator } from "./revision-coordinator";
import { ServerLanguage } from "./server-text";
import { StatusRegion } from "./status-region";
import { Toast } from "./toast";
import { Tooltip } from "./tooltip";
import { WorkspaceReturn } from "./workspace-return";
import { refusedByCategoryTree, writeRequiresRecovery } from "./write-failure";

/** What a change leaves to show. */
interface Outcome {
  /** The category to select. */
  selected: string;
  /** A category the change added, which the tree shows though another stays selected. */
  added?: string;
}

/** The identity the server gave a category it added. */
const createdId = (data: unknown) => (record(data) && nonempty(data["@id"]) ? data["@id"] : "");

/** The categories: browsing system hierarchies, seeing attach permission, and administering roots and roles. */
@Component({
  selector: "cedar-categories-page",
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    AppHeader,
    CategoryAccess,
    CategoryTree,
    FormsModule,
    Icon,
    ServerLanguage,
    StatusRegion,
    Toast,
    Tooltip,
    TranslatePipe,
    WorkspaceReturn,
  ],
  templateUrl: "./categories.html",
  styleUrl: "./categories.scss",
})
export class Categories implements OnInit, OnDestroy {
  readonly api = inject(Backend);
  private readonly i18n = inject(I18n);
  private readonly injector = inject(Injector);
  private readonly host: ElementRef<HTMLElement> = inject(ElementRef);
  private readonly router = inject(Router);
  private readonly route = inject(ActivatedRoute);
  private readonly destroy = inject(DestroyRef);
  private readonly tree = viewChild(CategoryTree);
  private readonly confirmation = inject(Confirmation);
  /** A change the tree rules out can be corrected and sent again without a reload. */
  readonly coordinator = new RevisionCoordinator(
    (error) => writeRequiresRecovery(error) && !refusedByCategoryTree(error),
  );
  readonly stale = this.coordinator.reloadRequired;
  readonly root = signal<CategoryNode | null>(null);
  readonly groups = signal<Principal[]>([]);
  readonly query = signal("");
  /** The category the address names. A tree that does not hold it leaves nothing selected. */
  readonly selectedId = signal("");
  /** Whether the address names a category the tree does not hold. */
  readonly missing = signal(false);
  readonly added = signal("");
  readonly loading = signal(true);
  readonly busy = signal(false);
  readonly error = signal("");
  readonly notice = signal("");
  private readonly notices = new NoticeRepeater(this.notice);
  readonly name = signal("");
  readonly description = signal("");
  readonly newName = signal("");
  readonly newRootOpen = signal(false);
  readonly newRootName = signal("");
  readonly newRootDescription = signal("");
  private etag: string | null = null;
  private readonly changing = new ChangeUnderWay();
  /** Ends when the latest read does. */
  private reading: Promise<void> = Promise.resolve();

  private readonly placed = computed(() => {
    const root = this.root();
    const id = this.selectedId();
    if (!root || !id || id === root["@id"]) return undefined;
    return findCategory(root, id);
  });
  readonly selected = computed(() => this.placed()?.node);
  /** The path to the category's parent, or nothing for a top-level category. */
  readonly parentPath = computed(() => categoryPath(this.placed()?.path.slice(0, -1) ?? []));
  /** The categories above the selected one, whose roles it inherits. The internal root is left out. */
  readonly above = computed(() => this.placed()?.path.slice(1, -1) ?? []);
  readonly canCreateRoot = computed(() => mayWith(this.root() ?? undefined, "createChildCategory"));
  readonly canAttach = computed(() => mayWith(this.selected(), "attachCategory"));
  /** What lets the person attach the category. An administrator may attach it without either. */
  readonly held = computed(() => {
    this.i18n.version();
    const rights = this.selected()?.currentUserPermissions;
    if (rights?.owner) return this.i18n.t("Categories.HeldAsOwner");
    const role = rights?.role;
    if (!role || role === "viewer") return "";
    return this.i18n.t("Categories.HeldByRole", { role: this.i18n.known("Roles." + role, role) });
  });
  readonly canUpdate = computed(() => mayWith(this.selected(), "updateCategory"));
  readonly canDelete = computed(() => mayWith(this.selected(), "deleteCategory"));
  readonly canCreate = computed(() => mayWith(this.selected(), "createChildCategory"));
  readonly dirty = computed(() => {
    const node = this.selected();
    return (
      !!node &&
      (this.name().trim() !== node["schema:name"].trim() ||
        this.description().trim() !== (node["schema:description"] ?? "").trim())
    );
  });
  /** Whether the name was emptied, which keeps Save disabled. */
  readonly nameMissing = computed(() => this.canUpdate() && !this.name().trim());
  /** For a browser that cannot size the box to its text, which then counts only the lines typed. */
  readonly descriptionRows = computed(() => Math.min(8, Math.max(2, this.description().split("\n").length)));
  /** Whether selecting another category would lose something typed. */
  private readonly unsaved = computed(
    () => (this.canUpdate() && this.dirty()) || (this.canCreate() && !!this.newName().trim()),
  );
  private readonly access = viewChild(CategoryAccess);
  private readonly unsavedRoot = computed(
    () => this.newRootOpen() && !!(this.newRootName().trim() || this.newRootDescription().trim()),
  );

  constructor() {
    // A change can fail while the person is far down the page, and the message is at the top. Focus
    // returned to a control scrolls to it a microtask after the page is drawn, so the message is
    // scrolled to after that.
    effect(() => {
      if (this.error()) this.showError();
    });
  }
  private showError() {
    afterNextRender(
      () =>
        queueMicrotask(() =>
          this.host.nativeElement.querySelector(".alert")?.scrollIntoView({ block: "nearest" }),
        ),
      { injector: this.injector },
    );
  }
  /**
   * Bring the selected category's details into view when they are not. On a narrow page they are
   * below the tree, and in a long tree they can be far above the category picked.
   */
  private showDetails() {
    afterNextRender(
      () => {
        const details = this.host.nativeElement.querySelector(".details");
        const top = details?.getBoundingClientRect().top ?? 0;
        if (top < 0 || top > window.innerHeight / 2) details?.scrollIntoView({ block: "start" });
      },
      { injector: this.injector },
    );
  }

  /** A search from the header lists its results in Workspace. */
  searchWorkspace(search: string) {
    void this.router.navigate(["/dashboard"], search ? { queryParams: { search } } : {});
  }
  async ngOnInit() {
    this.route.queryParamMap.pipe(takeUntilDestroyed(this.destroy)).subscribe((map) => {
      const id = map.get(CATEGORY_PARAM) ?? "";
      if (this.root()) void this.select(id);
      else this.selectedId.set(id);
    });
    await this.reload();
    if (this.selected()) this.showDetails();
  }
  /**
   * Whether the selected category may be left, for another or for another page. A change under way
   * ends first, so that a category picked meanwhile is selected after it. When its answer is overdue,
   * the person may leave the page without it.
   */
  async mayLeave(page: boolean) {
    if (!page) await this.changing.ended;
    else if (!(await this.changing.inTime())) return this.confirmation.confirm(this.i18n.t("Common.LeaveWhileSaving"));
    if (this.unsaved() || (page && this.unsavedRoot()))
      return this.confirmation.confirm(this.i18n.t("Categories.DiscardChanges"));
    const chosen = this.access()?.chosen();
    return !chosen || this.confirmation.confirm(this.i18n.t("Categories.Access.DiscardChosen", chosen));
  }
  @HostListener("window:beforeunload", ["$event"]) beforeUnload(event: BeforeUnloadEvent) {
    if (this.unsaved() || this.unsavedRoot() || this.access()?.chosen() || this.busy()) {
      event.preventDefault();
      event.returnValue = "";
    }
  }
  back() {
    void this.router.navigateByUrl(listingAddress());
  }
  /** Select a category through its address, which Back, a refresh and a shared link then keep. */
  pick(id: string) {
    if (id === this.selectedId()) this.showDetails();
    else void this.navigate(id);
  }
  private navigate(id: string, replaceUrl = false) {
    return this.router.navigate([], {
      relativeTo: this.route,
      queryParams: { [CATEGORY_PARAM]: id || null },
      queryParamsHandling: "merge",
      replaceUrl,
    });
  }
  ngOnDestroy() {
    this.notices.cancel();
    this.coordinator.dispose();
  }
  private path(id: string) {
    return "/categories/" + encodeURIComponent(id);
  }
  private fail(e: unknown) {
    this.error.set(categoryRefusal(e, this.i18n));
    if (e instanceof HttpError && e.status === 412) this.stale.set(true);
  }

  private async readTree(signal?: AbortSignal) {
    const { data } = await this.api.request<unknown>("/categories/tree", "GET", undefined, undefined, signal);
    if (!validCategoryTree(data)) throw new Error(this.i18n.t("Categories.InvalidTree"));
    return data;
  }
  /** The groups, by which Everyone is known. */
  private async readGroups(signal: AbortSignal): Promise<Principal[]> {
    const invalid = this.i18n.t("Permissions.InvalidResponse");
    const { data } = await principalPages<{ groups: Principal[] }>(
      this.api,
      groupDirectory(this.api.config),
      "groups",
      invalid,
      signal,
    );
    if (!uniquePrincipals(data?.groups)) throw new Error(invalid);
    return data.groups;
  }
  /** Read a category's revision, which a change to it states. The internal root is never shown or changed. */
  private async readRevision(root: CategoryNode, id: string, signal?: AbortSignal) {
    if (!id || id === root["@id"]) return null;
    const { data, etag } = await this.api.request<unknown>(this.path(id), "GET", undefined, undefined, signal);
    if (!record(data) || data["@id"] !== id || !nonempty(data["schema:name"]))
      throw new Error(this.i18n.t("Categories.InvalidResponse"));
    return etag;
  }
  /**
   * Show the tree just read with category `id` selected. What the person typed in a category still
   * selected is kept, and a field they left alone takes the value just read. After a save, all take it.
   */
  private show(root: CategoryNode, id: string, etag: string | null, saved = false) {
    const before = this.selected();
    const validId = id && id !== root["@id"] ? id : "";
    const node = validId ? findCategory(root, validId)?.node : undefined;
    const kept = !saved && !!before && before["@id"] === node?.["@id"];
    const editedName = kept && this.name() !== before["schema:name"];
    const editedDescription = kept && this.description() !== (before["schema:description"] ?? "");
    this.root.set(root);
    this.missing.set(!!validId && !node);
    this.selectedId.set(node ? validId : "");
    this.etag = node ? etag : null;
    if (!editedName) this.name.set(node?.["schema:name"] ?? "");
    if (!editedDescription) this.description.set(node?.["schema:description"] ?? "");
  }

  /** Start a read, which a change asked for meanwhile waits for. Call `ended` when it is over. */
  private read() {
    const operation = this.coordinator.read();
    if (!operation) return null;
    let ended = () => {};
    this.reading = new Promise((resolve) => (ended = resolve));
    return { operation, ended };
  }
  /**
   * Start a change once the read under way is over. A category just selected can still be waiting
   * for its revision, and a change asked for then would otherwise be lost.
   */
  private async startWrite() {
    while (this.coordinator.active && this.coordinator.phase() === "read") await this.reading;
    return this.coordinator.write();
  }
  /** Read everything the page shows, again after a failure. */
  async reload() {
    const read = this.read();
    if (!read) return;
    const { operation, ended } = read;
    this.loading.set(true);
    this.error.set("");
    try {
      if (!(await this.api.init()) || !operation.current()) return;
      const root = await this.readTree(operation.signal);
      const id = this.selectedId();
      const [groups, etag] = await Promise.all([
        this.readGroups(operation.signal),
        findCategory(root, id) ? this.readRevision(root, id, operation.signal) : null,
      ]);
      if (!operation.current()) return;
      this.groups.set(groups);
      this.show(root, id, etag);
      operation.finish();
    } catch (e) {
      if (!operation.current()) return;
      operation.fail(e);
      this.fail(e);
    } finally {
      if (operation.current()) this.loading.set(false);
      ended();
    }
  }
  async select(id: string) {
    if (this.busy()) {
      await this.changing.ended;
      if (this.route.snapshot.queryParamMap.get(CATEGORY_PARAM) !== id) return;
    }
    const root = this.root();
    if (!root) return;
    if (id === this.selectedId()) {
      this.missing.set(false);
      return;
    }
    if (this.stale()) {
      this.newName.set("");
      this.show(root, id, null);
      return this.reload();
    }
    const read = this.read();
    if (!read) return;
    const { operation, ended } = read;
    this.error.set("");
    this.newName.set("");
    this.added.set("");
    this.show(root, id, null);
    if (!this.selected()) {
      operation.finish();
      ended();
      return;
    }
    this.showDetails();
    try {
      const etag = await this.readRevision(root, id, operation.signal);
      if (!operation.current()) return;
      this.etag = etag;
      operation.finish();
    } catch (e) {
      if (!operation.current()) return;
      operation.fail(e);
      this.fail(e);
      this.stale.set(true);
    } finally {
      ended();
    }
  }
  async accessChanged(notice: string) {
    this.notices.show(notice);
    await this.readAgain();
  }
  /** A notice of what was done before does not stay beside a refusal. */
  dropNotice() {
    this.notices.cancel();
    this.notice.set("");
  }
  /** Read the tree again when what it holds, or what the person may do, can have changed. */
  async readAgain() {
    const read = this.read();
    if (!read) return;
    const { operation, ended } = read;
    try {
      const root = await this.readTree(operation.signal);
      if (!operation.current()) return;
      this.show(root, this.selectedId(), this.etag);
      operation.finish();
    } catch (e) {
      if (!operation.current()) return;
      operation.fail(e);
      this.stale.set(true);
      this.fail(e);
    } finally {
      ended();
    }
  }

  toggleNewRoot() {
    if (!this.canCreateRoot()) return;
    const next = !this.newRootOpen();
    this.newRootOpen.set(next);
    if (!next) {
      this.newRootName.set("");
      this.newRootDescription.set("");
      returnFocus(null, () => this.host.nativeElement.querySelector(".new-root-toggle"), this.injector);
    }
  }

  async createRoot() {
    const root = this.root();
    const name = this.newRootName().trim();
    if (!root || !this.canCreateRoot() || !name) return;
    const description = this.newRootDescription().trim();
    await this.write(async (operation) => {
      const { data } = await this.api.request<unknown>("/categories", "POST", {
        "schema:name": name,
        "schema:description": description,
        parentCategoryId: root["@id"],
      });
      if (operation.current()) {
        this.newRootName.set("");
        this.newRootDescription.set("");
        this.newRootOpen.set(false);
      }
      const added = createdId(data);
      // Details being edited stay open, and the tree shows the new category.
      return { selected: added && !this.unsaved() && !this.access()?.chosen() ? added : this.selectedId(), added };
    }, this.i18n.t("Categories.Created", { name }), { focusTree: true });
  }

  async save() {
    const node = this.selected();
    const name = this.name().trim();
    if (!node || !this.canUpdate() || !name || !this.dirty()) return;
    const description = this.description().trim();
    await this.write(
      async () => {
        await this.api.request<unknown>(
          this.path(node["@id"]),
          "PATCH",
          { "schema:name": name, "schema:description": description },
          this.revision(),
        );
        return { selected: node["@id"] };
      },
      this.i18n.t("Categories.DetailsSaved"),
      { saved: true },
    );
  }
  async create() {
    const parent = this.selected();
    const name = this.newName().trim();
    if (!parent || !this.canCreate() || !name) return;
    await this.write(async (operation) => {
      const { data } = await this.api.request<unknown>("/categories", "POST", {
        "schema:name": name,
        "schema:description": "",
        parentCategoryId: parent["@id"],
      });
      if (operation.current()) this.newName.set("");
      // The parent stays selected, so that the next category beneath it can be added.
      return { selected: parent["@id"], added: createdId(data) };
    }, this.i18n.t("Categories.Created", { name }));
  }
  async remove() {
    const node = this.selected();
    const root = this.root();
    const parent = this.placed()?.path.at(-2);
    if (!node || !root || !parent || !this.canDelete() || this.busy() || this.stale()) return;
    const decision = this.coordinator.checkpoint();
    const name = node["schema:name"];
    if (node.children.length) {
      this.dropNotice();
      this.error.set(this.whyKept(name, node.children.length, 0));
      this.showError();
      return;
    }
    if (
      !(await this.confirmation.confirm(
        this.i18n.t("Categories.ConfirmDelete", { name }),
        "field-attribute-value",
        "delete",
      ))
    )
      return;
    await this.reading;
    if (!decision() || this.selected() !== node) return;
    const nextSelected = parent["@id"] === root["@id"] ? "" : parent["@id"];
    await this.write(async () => {
      try {
        await this.api.request<unknown>(this.path(node["@id"]), "DELETE", undefined, this.revision());
      } catch (e) {
        throw this.explained(e, name);
      }
      this.newName.set("");
      return { selected: nextSelected };
    }, this.i18n.t("Categories.Deleted", { name }), { focusTree: true });
  }
  /** What keeps a category from being deleted, and what to do about it. */
  private whyKept(name: string, subcategories: number, artifacts: number) {
    return [
      subcategories && this.i18n.counted("Categories.HoldsSubcategories", subcategories, { name, count: subcategories }),
      artifacts && this.i18n.counted("Categories.OnArtifacts", artifacts, { name, count: artifacts }),
    ]
      .filter(Boolean)
      .join(" ");
  }
  /** The server says how much a category it would not delete still holds. */
  private explained(e: unknown, name: string) {
    if (!(e instanceof HttpError) || e.code !== "categoryCanNotBeDeleted") return e;
    const count = (key: string) => Number(e.parameters[key]) || 0;
    const why = this.whyKept(name, count("childCategoryCount"), count("artifactCount"));
    return why ? new HttpError(e.status, why, e.code) : e;
  }
  private revision() {
    if (!this.etag?.trim()) {
      this.stale.set(true);
      throw new Error(this.i18n.t("Categories.NoRevision"));
    }
    return this.etag;
  }
  /**
   * Move focus to the tree from a control the change removed, and from Delete, which now deletes the
   * category above. Focus the person has put elsewhere since stays there.
   */
  private focusTree() {
    afterNextRender(
      () =>
        queueMicrotask(() => {
          const active = document.activeElement;
          if (!active || active === document.body || active.matches(":disabled, .delete"))
            this.tree()?.stopItem()?.focus({ preventScroll: true });
        }),
      { injector: this.injector },
    );
  }
  /** Clear the search when it would hide a category a change left to show, or left it finding nothing. */
  private keepShown(root: CategoryNode, id: string) {
    const search = searchCategories(root, this.query(), this.i18n.language);
    if (!search) return;
    const placed = findCategory(root, id);
    if (placed ? !searchReaches(search, placed) : !search.matches.size) this.query.set("");
  }
  /**
   * Make a change, then read the tree again and show what the change left. After a change that
   * removes the control that made it, `focusTree` moves focus to the tree.
   */
  private async write(
    change: (operation: Operation) => Promise<Outcome>,
    notice: string,
    { saved = false, focusTree = false } = {},
  ) {
    if (this.busy() || this.stale()) return;
    let refocus = focusTakenFrom(this.host.nativeElement.querySelector<HTMLElement>(".columns"), this.injector);
    this.busy.set(true);
    this.error.set("");
    this.added.set("");
    const ended = this.changing.begin();
    const operation = await this.startWrite();
    if (!operation) {
      this.busy.set(false);
      refocus();
      ended();
      return;
    }
    let done = false;
    let refused = false;
    try {
      const { selected: id, added = "" } = await change(operation);
      if (!operation.current()) return;
      done = true;
      const root = await this.readTree();
      const etag = await this.readRevision(root, id);
      if (!operation.current()) return;
      const before = this.selectedId();
      this.show(root, id, etag, saved);
      this.added.set(added);
      this.keepShown(root, added || id);
      this.notices.show(notice);
      operation.finish();
      if (focusTree) refocus = () => this.focusTree();
      if (id !== before) {
        this.showDetails();
        // A deleted category's address would lead nowhere, so another takes its place. A category
        // picked during the change is selected next instead.
        if (!this.router.currentNavigation()) void this.navigate(id, !added);
      }
    } catch (e) {
      if (!operation.current()) return;
      operation.fail(e);
      // The change was made and what it left was not read, so nothing here is certain.
      if (done) {
        this.stale.set(true);
        this.notices.show(notice);
      } else this.dropNotice();
      this.fail(e);
      refused = refusedByCategoryTree(e);
    } finally {
      if (operation.current()) {
        this.busy.set(false);
        refocus();
      }
      ended();
    }
    // What the tree already holds, and the page may not show yet, is why it was refused.
    if (refused) await this.readAgain();
  }
}
