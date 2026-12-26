import {
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  Injector,
  OnDestroy,
  OnInit,
  afterNextRender,
  computed,
  effect,
  inject,
  signal,
} from "@angular/core";
import { FormsModule } from "@angular/forms";
import { Router } from "@angular/router";
import { TranslatePipe } from "@ngx-translate/core";
import { nonempty, record, uniquePrincipals } from "./access-validation";
import { AppHeader } from "./app-header";
import { Backend, HttpError } from "./backend.service";
import {
  CategoryNode,
  categoryPath,
  findCategory,
  mayWith,
  validCategoryTree,
} from "./category";
import { CategoryAccess } from "./category-access";
import { CategoryTree } from "./category-tree";
import { Confirmation } from "./confirmation";
import { focusTakenFrom } from "./focus-return";
import { I18n } from "./i18n";
import { Icon } from "./icon";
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
  private readonly confirmation = inject(Confirmation);
  /** A change the tree rules out can be corrected and sent again without a reload. */
  readonly coordinator = new RevisionCoordinator(
    (error) => writeRequiresRecovery(error) && !refusedByCategoryTree(error),
  );
  readonly stale = this.coordinator.reloadRequired;
  readonly root = signal<CategoryNode | null>(null);
  readonly groups = signal<Principal[]>([]);
  readonly query = signal("");
  readonly selectedId = signal("");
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
      (this.name().trim() !== node["schema:name"] ||
        this.description().trim() !== (node["schema:description"] ?? ""))
    );
  });

  constructor() {
    // A change can fail while the person is far down the page, and the message is at the top. Focus
    // returned to a control scrolls to it a microtask after the page is drawn, so the message is
    // scrolled to after that.
    effect(() => {
      if (!this.error()) return;
      afterNextRender(
        () =>
          queueMicrotask(() =>
            this.host.nativeElement.querySelector(".alert")?.scrollIntoView({ block: "nearest" }),
          ),
        { injector: this.injector },
      );
    });
  }

  /** A search from the header lists its results in Workspace. */
  searchWorkspace(search: string) {
    void this.router.navigate(["/dashboard"], search ? { queryParams: { search } } : {});
  }
  ngOnInit() {
    return this.reload();
  }
  ngOnDestroy() {
    this.notices.cancel();
    this.coordinator.dispose();
  }
  private path(id: string) {
    return "/categories/" + encodeURIComponent(id);
  }
  private fail(e: unknown) {
    this.error.set(e instanceof Error ? e.message : String(e));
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
    this.selectedId.set(node ? validId : "");
    this.etag = node ? etag : null;
    if (!editedName) this.name.set(node?.["schema:name"] ?? "");
    if (!editedDescription) this.description.set(node?.["schema:description"] ?? "");
  }

  /** Read everything the page shows, again after a failure. */
  async reload() {
    const operation = this.coordinator.read();
    if (!operation) return;
    this.loading.set(true);
    this.error.set("");
    try {
      if (!(await this.api.init()) || !operation.current()) return;
      const root = await this.readTree(operation.signal);
      const currentId = this.selectedId();
      const id = currentId && currentId !== root["@id"] && findCategory(root, currentId) ? currentId : "";
      const [groups, etag] = await Promise.all([
        this.readGroups(operation.signal),
        this.readRevision(root, id, operation.signal),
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
    }
  }
  async select(id: string) {
    const root = this.root();
    if (!root || this.busy() || id === this.selectedId() || id === root["@id"]) return;
    if (this.stale()) {
      this.newName.set("");
      this.show(root, id, null);
      return this.reload();
    }
    const operation = this.coordinator.read();
    if (!operation) return;
    this.error.set("");
    this.newName.set("");
    this.show(root, id, null);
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
    }
  }
  /** Read the tree again after a role changed, since that can change what the person may do. */
  async accessChanged(notice: string) {
    this.notices.show(notice);
    const operation = this.coordinator.read();
    if (!operation) return;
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
    }
  }

  toggleNewRoot() {
    if (!this.canCreateRoot()) return;
    const next = !this.newRootOpen();
    this.newRootOpen.set(next);
    if (!next) {
      this.newRootName.set("");
      this.newRootDescription.set("");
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
      return record(data) && nonempty(data["@id"]) ? data["@id"] : this.selectedId();
    }, this.i18n.t("Categories.Created", { name }));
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
        return node["@id"];
      },
      this.i18n.t("Categories.DetailsSaved"),
      true,
    );
  }
  async create() {
    const parent = this.selected();
    const name = this.newName().trim();
    if (!parent || !this.canCreate() || !name) return;
    await this.write(async (operation) => {
      await this.api.request<unknown>("/categories", "POST", {
        "schema:name": name,
        "schema:description": "",
        parentCategoryId: parent["@id"],
      });
      if (operation.current()) this.newName.set("");
      // The parent stays selected, so that the next category beneath it can be added.
      return parent["@id"];
    }, this.i18n.t("Categories.Created", { name }));
  }
  async remove() {
    const node = this.selected();
    const root = this.root();
    const parent = this.placed()?.path.at(-2);
    if (!node || !root || !parent || !this.canDelete() || this.busy() || this.stale()) return;
    const decision = this.coordinator.checkpoint();
    const name = node["schema:name"];
    if (
      !(await this.confirmation.confirm(
        this.i18n.t("Categories.ConfirmDelete", { name }),
        "field-attribute-value",
        "delete",
      )) ||
      !decision() ||
      this.selected() !== node
    )
      return;
    const nextSelected = parent["@id"] === root["@id"] ? "" : parent["@id"];
    await this.write(async () => {
      await this.api.request<unknown>(this.path(node["@id"]), "DELETE", undefined, this.revision());
      return nextSelected;
    }, this.i18n.t("Categories.Deleted", { name }));
  }
  private revision() {
    if (!this.etag?.trim()) {
      this.stale.set(true);
      throw new Error(this.i18n.t("Categories.NoRevision"));
    }
    return this.etag;
  }
  /** Make a change, then read the tree again and select the category the change names. */
  private async write(change: (operation: Operation) => Promise<string>, notice: string, saved = false) {
    if (this.busy() || this.stale()) return;
    const operation = this.coordinator.write();
    if (!operation) return;
    const refocus = focusTakenFrom(this.host.nativeElement.querySelector<HTMLElement>(".details"), this.injector);
    this.busy.set(true);
    this.error.set("");
    let done = false;
    try {
      const id = await change(operation);
      if (!operation.current()) return;
      done = true;
      this.notices.show(notice);
      const root = await this.readTree();
      const etag = await this.readRevision(root, id);
      if (!operation.current()) return;
      this.show(root, id, etag, saved);
      operation.finish();
    } catch (e) {
      if (!operation.current()) return;
      operation.fail(e);
      // The change was made and what it left was not read, so nothing here is certain.
      if (done) this.stale.set(true);
      this.fail(e);
    } finally {
      if (operation.current()) {
        this.busy.set(false);
        refocus();
      }
    }
  }
}
