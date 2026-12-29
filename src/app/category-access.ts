import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  ElementRef,
  Injector,
  afterNextRender,
  computed,
  effect,
  inject,
  input,
  output,
  signal,
  untracked,
  viewChild,
  viewChildren,
} from "@angular/core";
import { FormsModule } from "@angular/forms";
import { TranslatePipe } from "@ngx-translate/core";
import { samePermissions, validPermissions } from "./access-validation";
import { Backend, HttpError } from "./backend.service";
import { CategoryNode, mayWith } from "./category";
import { categoryRefusal } from "./category-refusal";
import { Confirmation } from "./confirmation";
import { focusTakenFrom } from "./focus-return";
import { alreadyListed } from "./folded";
import { GroupPicker } from "./group-picker";
import { I18n } from "./i18n";
import { Icon } from "./icon";
import { inheritedRoles, RolesAbove } from "./inherited-roles";
import { Grant, listedGroups, Permissions, Principal, principalName, slowSave } from "./permissions-dialog";
import { RevisionCoordinator } from "./revision-coordinator";
import { ServerLanguage } from "./server-text";
import { ListSearch } from "./list-search";
import { emailsForSharedNames } from "./shared-names";
import { showRow } from "./show-row";
import { StatusRegion } from "./status-region";
import { UserSearch } from "./user-search";
import { Tooltip } from "./tooltip";

/**
 * Everyone may see every category, so Viewer is never offered here. A Viewer role already stored is
 * still shown, and is kept until someone changes it.
 */
const offeredRoles = ["classifier", "editor", "manager"];
/** Every role, each allowing all that those before it do. */
const roleOrder = ["viewer", ...offeredRoles];

/** How long the roles are read before the page says so, which spares a quick answer the flicker. */
export const slowReadDelay = 300;

/** Who owns a category and who has a role on it. Each change is saved as it is made. */
@Component({
  selector: "cedar-category-access",
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [FormsModule, GroupPicker, Icon, ServerLanguage, StatusRegion, Tooltip, TranslatePipe],
  templateUrl: "./category-access.html",
  styleUrl: "./category-access.scss",
})
export class CategoryAccess {
  readonly category = input.required<CategoryNode>();
  /** The categories above it, whose roles it inherits, with the nearest last. */
  readonly above = input<CategoryNode[]>([]);
  readonly groups = input.required<Principal[]>();
  /** A role or the owner changed, which may change what the person themselves may do. */
  readonly changed = output<string>();
  /** The person asked for the roles again, as when theirs changed while they worked. */
  readonly reread = output();
  /** A change was refused. */
  readonly refused = output();
  private readonly api = inject(Backend);
  private readonly i18n = inject(I18n);
  private readonly injector = inject(Injector);
  private readonly host: ElementRef<HTMLElement> = inject(ElementRef);
  private readonly confirmation = inject(Confirmation);
  readonly coordinator = new RevisionCoordinator();
  readonly stale = this.coordinator.reloadRequired;
  readonly permissions = signal<Permissions | null>(null);
  /** The roles on each category above, with the nearest first. */
  private readonly aboveRoles = signal<RolesAbove[]>([]);
  readonly busy = signal(false);
  /** Whether the roles have been read for long enough to say so. */
  readonly slow = signal(false);
  private slowTimer?: ReturnType<typeof setTimeout>;
  readonly error = signal("");
  /** Why the last search for a user failed. */
  readonly searchError = signal("");
  readonly personId = signal("");
  readonly role = signal("classifier");
  private etag: string | null = null;

  /** Whether a change is being saved, during which the next user or group can be looked up. */
  readonly saving = computed(() => this.coordinator.phase() === "write");
  /** Whether a change has taken long enough to save to say so. */
  readonly slowToSave = signal(false);
  private saveTimer?: ReturnType<typeof setTimeout>;
  /** The role being saved for someone, which their row shows until the outcome is known. */
  private readonly changing = signal<{ id: string; role: string } | null>(null);
  private readonly picker = viewChild(GroupPicker);
  private readonly rowElements = viewChildren<ElementRef<HTMLElement>>("grantRow");

  readonly canManage = computed(() => mayWith(this.category(), "manageGrants"));
  readonly canTransfer = computed(() => mayWith(this.category(), "transferOwnership"));
  readonly principalName = (p: Principal) => principalName(p, this.i18n);
  private readonly userSearch = new UserSearch<Principal>(
    this.api,
    this.principalName,
    () => this.i18n.t("Permissions.InvalidResponse"),
    () => this.i18n.language,
  );
  /** What each role allows, in the order the dialog explains them. */
  readonly roleHelp = [
    { role: "classifier", key: "Categories.Access.Classifier" },
    { role: "editor", key: "Categories.Access.Editor" },
    { role: "manager", key: "Categories.Access.Manager" },
  ];
  readonly roleName = (role: string) => this.i18n.known("Roles." + role, role);
  readonly grants = computed((): Grant[] => {
    const p = this.permissions();
    return p ? this.grantsIn(p) : [];
  });
  private grantsIn(p: Permissions): Grant[] {
    const groups = new Map(listedGroups(this.groups()).map((g) => [g["@id"], g]));
    return [
      ...p.userPermissions.map((g) => ({ node: g.user, role: g.role, kind: "user" as const })),
      // Permission extracts omit specialGroup; the directory owns that identity.
      ...p.groupPermissions.map((g) => ({
        node: { ...g.group, ...groups.get(g.group["@id"]) },
        role: g.role,
        kind: "group" as const,
      })),
    ];
  }
  /** The roles that reach this category from those above it, where they are changed. */
  private readonly inherited = computed(() =>
    // Everyone may see every category, so Viewer adds nothing.
    inheritedRoles(this.permissions(), this.aboveRoles(), (p) => this.grantsIn(p), roleOrder, "viewer"),
  );
  /** The email address of each person here who has the same name as another. */
  private readonly sharedNameEmails = computed(() => {
    this.i18n.version();
    const owner = this.permissions()?.owner;
    const people = new Map(owner ? [[owner["@id"], owner]] : []);
    for (const { kind, node } of [...this.grants(), ...this.inherited()])
      if (kind === "user") people.set(node["@id"], node);
    return emailsForSharedNames([...people.values()], this.principalName);
  });
  readonly emailOf = (p: Principal) => this.sharedNameEmails().get(p["@id"]) ?? "";
  /** A name, with the email address when someone else here has the same one. */
  readonly fullName = (p: Principal) => {
    const email = this.emailOf(p);
    return email ? `${this.principalName(p)} (${email})` : this.principalName(p);
  };
  /** Names in the order the person's language gives them. */
  private readonly order = computed(() => {
    this.i18n.version();
    return new Intl.Collator(this.i18n.locale(undefined), { numeric: true });
  });
  readonly rows = computed(() => {
    this.i18n.version();
    const changing = this.changing();
    const rows = this.grants().map((grant) => {
      const name = this.fullName(grant.node);
      const roles = this.rolesFor(grant.node);
      return {
        grant,
        role: changing?.id === grant.node["@id"] ? changing.role : grant.role,
        name,
        shownName: this.principalName(grant.node),
        email: this.emailOf(grant.node),
        isGroup: grant.kind === "group",
        roles: roles.includes(grant.role) ? roles : [grant.role, ...roles],
        roleAria: this.i18n.t("Permissions.RoleFor", { name }),
        ownerAria: this.i18n.t("Permissions.MakeOwner", { name }),
        removeAria: this.i18n.t("Permissions.RemoveAccessFor", { name }),
      };
    });
    return rows.sort((a, b) => this.order().compare(a.name, b.name));
  });
  /** Everyone who has a role from a category above, by name. */
  readonly inheritedRows = computed(() =>
    this.inherited()
      .map(({ node, role, kind, from }) => ({
        id: node["@id"],
        name: this.fullName(node),
        shownName: this.principalName(node),
        email: this.emailOf(node),
        isGroup: kind === "group",
        role,
        from,
      }))
      .sort((a, b) => this.order().compare(a.name, b.name)),
  );
  /** The owner and everyone who has a role, who are not offered again. */
  private readonly present = computed(() => {
    const present = new Set(this.grants().map((g) => g.node["@id"]));
    const owner = this.permissions()?.owner["@id"];
    if (owner !== undefined) present.add(owner);
    return present;
  });
  readonly findUsers = computed(() => this.userSearch.excluding(this.present()));
  /** Someone the picker leaves out because they have a role already, which it then says. */
  readonly leftOut = computed(() => {
    this.i18n.version();
    const owner = this.permissions()?.owner;
    const names = [...(owner ? [this.principalName(owner)] : []), ...this.rows().map((row) => row.shownName)];
    return alreadyListed(
      names,
      this.i18n.language,
      (name) => this.i18n.t("Categories.Access.HasRole", { name }),
      () => this.i18n.t("Categories.Access.AllHaveRole"),
    );
  });
  readonly options = computed(() => {
    this.i18n.version();
    return listedGroups(this.groups())
      .filter((group) => !this.present().has(group["@id"]))
      .map((group) => ({
        id: group["@id"],
        name: this.principalName(group),
        label: this.i18n.t("Permissions.GroupSuffix", { name: this.principalName(group) }),
      }))
      .sort((a, b) => this.order().compare(a.label, b.label));
  });
  /** The user or group chosen in the picker, unless they have come to have a role. */
  readonly person = computed((): (Principal & { kind: "user" | "group" }) | undefined => {
    const id = this.personId();
    if (!id || this.present().has(id)) return undefined;
    const group = listedGroups(this.groups()).find((g) => g["@id"] === id);
    if (group) return { ...group, kind: "group" };
    const user = this.userSearch.user(id);
    return user && { ...user, kind: "user" };
  });
  /** Who was chosen in the picker and not added, with the role they would have. */
  readonly chosen = computed(() => {
    const person = this.canManage() ? this.person() : undefined;
    return person && { name: this.userSearch.label(person), role: this.roleName(this.role()) };
  });
  readonly search = new ListSearch(() => {
    const owner = this.permissions()?.owner;
    return [...(owner ? [this.fullName(owner)] : []), ...[...this.rows(), ...this.inheritedRows()].map((row) => row.name)];
  }, this.i18n);
  readonly shownRows = computed(() => this.rows().filter((row) => this.search.shows(row.name)));
  readonly shownInheritedRows = computed(() => this.inheritedRows().filter((row) => this.search.shows(row.name)));
  /** What the owner checkbox of a user or group does, or why it does nothing. */
  ownerHelp(isGroup: boolean) {
    if (isGroup) return "Categories.Access.GroupCannotOwn";
    return this.canTransfer() ? "Permissions.MakeUserOwner" : "Permissions.OnlyOwnerTransfers";
  }
  /** Everyone may only be a Classifier, which opens the category to every user. */
  rolesFor(principal: Principal | undefined) {
    return principal?.specialGroup ? ["classifier"] : offeredRoles;
  }

  constructor() {
    inject(DestroyRef).onDestroy(() => {
      clearTimeout(this.slowTimer);
      clearTimeout(this.saveTimer);
      this.coordinator.dispose();
    });
    const id = computed(() => this.category()["@id"]);
    effect(() => {
      id();
      untracked(() => {
        this.coordinator.reset();
        this.permissions.set(null);
        this.pick("");
        this.search.query.set("");
        void this.load();
      });
    });
  }

  private get path() {
    return this.pathOf(this.category());
  }
  private pathOf(category: CategoryNode) {
    return "/categories/" + encodeURIComponent(category["@id"]) + "/permissions";
  }
  pick(id: string) {
    this.personId.set(id);
    this.role.set("classifier");
  }
  private valid(data: unknown) {
    if (!validPermissions(data, this.groups(), roleOrder, ["viewer", "classifier"]))
      throw new Error(this.i18n.t("Permissions.InvalidResponse"));
    return data;
  }
  private accept(reply: { data: unknown; etag: string | null }) {
    const permissions = this.valid(reply.data);
    this.permissions.set(permissions);
    this.etag = reply.etag;
    return permissions;
  }
  private revision() {
    if (!this.etag?.trim()) throw new Error(this.i18n.t("Permissions.NoRevision"));
    return this.etag;
  }
  private fail(e: unknown) {
    this.error.set(categoryRefusal(e, this.i18n));
    if (e instanceof HttpError && e.status === 412) this.stale.set(true);
  }
  async load() {
    const operation = this.coordinator.read();
    if (!operation) return;
    this.busy.set(true);
    this.error.set("");
    this.searchError.set("");
    clearTimeout(this.slowTimer);
    this.slow.set(false);
    this.slowTimer = setTimeout(() => this.slow.set(this.busy() && !this.permissions()), slowReadDelay);
    try {
      const read = (category: CategoryNode) =>
        this.api.request<unknown>(this.pathOf(category), "GET", undefined, undefined, operation.signal);
      const [reply, above] = await Promise.all([
        read(this.category()),
        Promise.all(
          this.above().map(async (category) => ({
            from: category["schema:name"],
            permissions: this.valid((await read(category)).data),
          })),
        ),
      ]);
      if (!operation.current()) return;
      this.aboveRoles.set(above.reverse());
      this.accept(reply);
      operation.finish();
    } catch (e) {
      if (!operation.current()) return;
      operation.fail(e);
      this.permissions.set(null);
      this.fail(e);
    } finally {
      if (operation.current()) {
        clearTimeout(this.slowTimer);
        this.slow.set(false);
        this.busy.set(false);
      }
    }
  }
  /** Read the roles again when asked to. What the person may do here can have changed with them. */
  async reload() {
    const refocus = focusTakenFrom(this.host.nativeElement, this.injector);
    this.reread.emit();
    await this.load();
    refocus();
  }
  async add() {
    const person = this.person();
    if (!person) return;
    const role = this.role();
    if (!this.rolesFor(person).includes(role)) return;
    if (this.busy() || this.stale()) return;
    this.picker()?.readyForNext();
    const saved = await this.save([...this.grants(), { node: person, kind: person.kind, role }]);
    // Someone picked while this was saved is the next to add.
    if (!saved) return;
    if (this.personId() === person["@id"]) this.pick("");
    const added = this.rows().find(({ grant }) => grant.node["@id"] === person["@id"]);
    if (added) this.search.reveal(added.name);
    const row = () => this.shownRows().findIndex(({ grant }) => grant.node["@id"] === person["@id"]);
    afterNextRender(() => showRow(this.rowElements()[row()]?.nativeElement, this.host.nativeElement), {
      injector: this.injector,
    });
  }
  async changeRole(grant: Grant, role: string) {
    if (!this.canManage() || !this.rolesFor(grant.node).includes(role)) return;
    // Only a Manager gives roles, so someone who gives up that role cannot always take it back.
    const givesUp =
      grant.role === "manager" && role !== "manager" && grant.node["@id"] === this.api.profile["@id"];
    if (givesUp && !(await this.confirmed("Categories.Access.ConfirmOwnRole", grant, { role: this.roleName(role) })))
      return;
    const id = grant.node["@id"];
    this.changing.set({ id, role });
    await this.save(this.grants().map((g) => (g.node["@id"] === id ? { ...g, role } : g)));
    this.changing.set(null);
  }
  async remove(grant: Grant) {
    if (!this.canManage() || !(await this.confirmed("Categories.Access.ConfirmRemove", grant, { heading: "delete" }))) return;
    await this.save(this.grants().filter((g) => g.node["@id"] !== grant.node["@id"]));
  }
  async transfer(grant: Grant) {
    if (!this.canTransfer() || grant.kind !== "user") return;
    if (!(await this.confirmed("Categories.Access.ConfirmTransfer", grant))) return;
    const newOwnerId = grant.node["@id"];
    await this.write(
      (revision) => this.api.request<unknown>(this.path, "PATCH", { newOwnerId }, revision),
      (actual) => actual.owner["@id"] === newOwnerId,
      this.i18n.t("Permissions.Transferred", { name: this.fullName(grant.node) }),
    );
  }
  /** Ask first, and give up if what was asked about has changed by the time of the answer. */
  private async confirmed(key: string, grant: Grant, { heading = "", role = "" } = {}) {
    if (this.busy() || this.stale()) return false;
    const decision = this.coordinator.checkpoint();
    const permissions = this.permissions();
    const answer = await this.confirmation.confirm(
      this.i18n.t(key, { name: this.fullName(grant.node), category: this.category()["schema:name"], role }),
      "permissions",
      heading,
    );
    return answer && decision() && this.permissions() === permissions;
  }
  private save(grants: Grant[]) {
    const current = this.permissions();
    if (!current || !this.canManage()) return Promise.resolve(false);
    const expected: Permissions = {
      owner: { "@id": current.owner["@id"] },
      userPermissions: grants
        .filter((g) => g.kind === "user")
        .map((g) => ({ user: { "@id": g.node["@id"] }, role: g.role })),
      groupPermissions: grants
        .filter((g) => g.kind === "group")
        .map((g) => ({ group: { "@id": g.node["@id"] }, role: g.role })),
    };
    const { userPermissions, groupPermissions } = expected;
    return this.write(
      (revision) => this.api.request<unknown>(this.path, "PUT", { userPermissions, groupPermissions }, revision),
      (actual) => samePermissions(actual, expected),
      this.i18n.t("Permissions.Saved"),
    );
  }
  private async write(
    request: (revision: string) => Promise<{ data: unknown; etag: string | null }>,
    acknowledges: (actual: Permissions) => boolean,
    notice: string,
  ) {
    if (this.busy() || this.stale()) return false;
    const operation = this.coordinator.write();
    if (!operation) return false;
    const refocus = focusTakenFrom(this.host.nativeElement, this.injector);
    this.busy.set(true);
    this.error.set("");
    this.saveTimer = setTimeout(() => this.slowToSave.set(true), slowSave);
    try {
      const reply = await request(this.revision());
      if (!operation.current()) return false;
      if (!acknowledges(this.accept(reply))) throw new Error(this.i18n.t("Permissions.InvalidResponse"));
      operation.finish();
      this.changed.emit(notice);
      return true;
    } catch (e) {
      if (operation.current()) {
        operation.fail(e);
        this.fail(e);
        this.refused.emit();
      }
      return false;
    } finally {
      clearTimeout(this.saveTimer);
      this.slowToSave.set(false);
      if (operation.current()) {
        this.busy.set(false);
        refocus();
      }
    }
  }
}
