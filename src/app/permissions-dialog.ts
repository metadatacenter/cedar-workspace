import { overdueSave } from "./change-under-way";
import { groupDirectory, principalPages } from "./principal-pages";
import { UserSearch } from "./user-search";
import { RevisionCoordinator } from "./revision-coordinator";
import {
  samePermissions,
  uniquePrincipals,
  validAccessReport,
  validPermissions,
} from "./access-validation";
import { Tooltip } from "./tooltip";
import { Toast } from "./toast";
import { Confirmation } from "./confirmation";
import { DialogKeyboard } from "./dialog-keyboard";
import {
  AfterViewInit,
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  EventEmitter,
  Injector,
  Input,
  OnDestroy,
  OnInit,
  Output,
  ViewChild,
  afterNextRender,
  computed,
  inject,
  signal,
  viewChild,
  viewChildren,
} from "@angular/core";
import { focusTakenFrom } from "./focus-return";
import { alreadyListed } from "./folded";
import { NoticeRepeater } from "./notice-repeater";
import { FormsModule } from "@angular/forms";
import { TranslatePipe } from "@ngx-translate/core";
import { Backend, HttpError } from "./backend.service";
import { Resource, resourceIcon, statusLanguage, statusText, title, can, versioned } from "./resource";
import { groupLabel } from "./group-label";
import { GroupPicker } from "./group-picker";
import { Icon } from "./icon";
import { inheritedRoles, RolesAbove } from "./inherited-roles";
import { I18n } from "./i18n";
import { permissionRefusal } from "./permission-refusal";
import { ServerLanguage } from "./server-text";
import { ListSearch } from "./list-search";
import { emailsForSharedNames } from "./shared-names";
import { showRow } from "./show-row";
import { StatusRegion } from "./status-region";
import { uncertainWrite } from "./write-failure";

export interface Principal {
  "@id": string;
  "schema:name"?: string;
  firstName?: string;
  lastName?: string;
  specialGroup?: boolean | string;
  /** Given for a person on a permissions list, and not for one a search finds. */
  email?: string | null;
  /** Set on a group read from the group list, the only place that says which group is built in. */
  listed?: boolean;
}
export const listedGroups = (groups: Principal[]) => groups.map((group) => ({ ...group, listed: true }));
export interface Grant {
  node: Principal;
  kind: "user" | "group";
  role: string;
}
export interface Permissions {
  owner: Principal;
  userPermissions: { user: Principal; role: string }[];
  groupPermissions: { group: Principal; role: string }[];
}
export const principalName = (p: Principal, i18n: Pick<I18n, "t">) =>
  p.specialGroup
    ? i18n.t("Common.Everyone")
    : (p["schema:name"] && (p.listed ? groupLabel(p["schema:name"], false, i18n) : p["schema:name"])) ||
      [p.firstName, p.lastName].filter(Boolean).join(" ") ||
      i18n.t("Common.UnnamedUser");

/** What a page calls a role. */
export const roleName = (role: string, i18n: Pick<I18n, "known">) => i18n.known("Roles." + role, role);

/** Everyone given a role, the people and then the groups. `directory` is the group list. */
export function grantsGiven(permissions: Permissions, directory: Principal[]): Grant[] {
  const groups = new Map(directory.map((group) => [group["@id"], group]));
  return [
    ...permissions.userPermissions.map((g) => ({
      node: g.user,
      role: g.role,
      kind: "user" as const,
    })),
    ...permissions.groupPermissions.map((g) => ({
      // Permission extracts omit specialGroup; the directory owns that identity.
      node: { ...g.group, ...groups.get(g.group["@id"]) },
      role: g.role,
      kind: "group" as const,
    })),
  ];
}

/** Every role, each allowing all that those before it do. */
const roleOrder = ["viewer", "editor", "manager"];

/** How long a change takes to save before the dialog says so, which spares a quick one the flicker. */
export const slowSave = 400;

@Component({
  selector: "cedar-permissions-dialog",
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    Tooltip,
    Toast,
    DialogKeyboard,
    FormsModule,
    GroupPicker,
    Icon,
    TranslatePipe,
    ServerLanguage,
    StatusRegion,
  ],
  templateUrl: "./permissions-dialog.html",
  styleUrl: "./permissions-dialog.scss",
})
export class PermissionsDialog implements OnInit, AfterViewInit, OnDestroy {
  readonly confirmation = inject(Confirmation);
  private readonly i18n = inject(I18n);
  private readonly _resource = signal<Resource>(undefined!);
  private context = "";
  private initialized = false;
  @Input({ required: true })
  set resource(value: Resource) {
    // Own the input: later in-place host edits must not retarget an ACL operation.
    this._resource.set(structuredClone(value));
    const context = JSON.stringify([
      value["@id"],
      value.resourceType,
      value.currentUserPermissions,
    ]);
    if (context === this.context || !this.coordinator.active) return;
    this.context = context;
    this.coordinator.reset();
    this.stopWaiting();
    this.changing.set(null);
    this.current.set(null);
    this.permissions.set(null);
    this.aboveRoles.set([]);
    this.rolesHidden.set(false);
    this.groups.set([]);
    this.etag = null;
    this.selectPerson("");
    this.search.query.set("");
    this.error.set("");
    this.searchError.set("");
    this.notice.set("");
    this.failedChange.set("");
    this.busy.set(false);
    if (this.initialized) void this.load();
  }
  get resource() {
    return this._resource();
  }
  @Output() closed = new EventEmitter<string | undefined>();
  /** Closed with a change still being saved, and what to say of it. */
  @Output() closedUnfinished = new EventEmitter<string>();
  @ViewChild("dialog", { static: true }) dialog!: ElementRef<HTMLDialogElement>;
  readonly api = inject(Backend);
  private readonly injector = inject(Injector);
  readonly busy = signal(true);
  readonly error = signal("");
  /** Why the last search for a user failed. */
  readonly searchError = signal("");
  readonly notice = signal("");
  private readonly notices = new NoticeRepeater(this.notice);
  readonly failedChange = signal("");
  readonly coordinator = new RevisionCoordinator();
  readonly stale = this.coordinator.reloadRequired;
  readonly current = signal<Resource | null>(null);
  readonly permissions = signal<Permissions | null>(null);
  readonly groups = signal<Principal[]>([]);
  readonly title = (r: Resource) => title(r, this.i18n.t("Common.Untitled"));
  readonly resourceIcon = resourceIcon;
  readonly principalName = (p: Principal) => principalName(p, this.i18n);
  private readonly userSearch = new UserSearch<Principal>(
    this.api,
    this.principalName,
    () => this.i18n.t("Permissions.InvalidResponse"),
    () => this.i18n.language,
  );
  /** Whether a change is being saved. The dialog stays open until its outcome is known, or is overdue. */
  readonly saving = computed(() => this.coordinator.phase() === "write");
  /** Whether a change has gone so long without an answer that one may never come. */
  readonly overdue = signal(false);
  private overdueTimer?: ReturnType<typeof setTimeout>;
  /** Whether a change has taken long enough to save to say so. */
  readonly slow = signal(false);
  private slowTimer?: ReturnType<typeof setTimeout>;
  /** The role being saved for someone, which their row shows until the outcome is known. */
  private readonly changing = signal<{ id: string; role: string } | null>(null);
  private readonly picker = viewChild(GroupPicker);
  private readonly grantRowElements = viewChildren<ElementRef<HTMLElement>>("grantRow");
  private roleName(role: string) {
    return roleName(role, this.i18n);
  }
  private readonly _personId = signal("");
  get personId(): string {
    return this._personId();
  }
  set personId(value: string) {
    this._personId.set(value);
  }
  private readonly _role = signal("viewer");
  get role(): string {
    return this._role();
  }
  set role(value: string) {
    this._role.set(value);
  }
  etag: string | null = null;

  private originalFocus = document.activeElement as HTMLElement | null;
  get canManage() {
    return can(this.current() || undefined, "manageGrants");
  }
  get canTransfer() {
    return can(this.current() || undefined, "transferOwnership");
  }
  get callerAccessMessage() {
    const access = this.current()?.currentUserPermissions;
    if (access?.owner === true) return this.i18n.t("Permissions.YouOwn");
    if (access?.role && ["viewer", "editor", "manager"].includes(access.role))
      return this.i18n.t("Permissions.YourRole", {
        role: this.roleName(access.role),
      });
    // A missing role can accompany administrative capabilities. It is not a denial.
    return this.i18n.t("Permissions.RoleUnavailable");
  }
  get managementMessage() {
    if (!Array.isArray(this.current()?.currentUserPermissions?.capabilities))
      return "Permissions.ManagementUnavailable";
    return this.canManage
      ? "Permissions.CanManage"
      : "Permissions.CannotManage";
  }
  // The grants and the groups that can be added follow the permissions and the group directory, and
  // are computed again only when those change, since the template reads both on every check of the page.
  private readonly grantList = computed((): Grant[] => {
    const p = this.permissions();
    return p ? this.grantsIn(p) : [];
  });
  private grantsIn(p: Permissions): Grant[] {
    return grantsGiven(p, this.groups());
  }
  /** The roles on each folder this is in, with the nearest first. */
  private readonly aboveRoles = signal<RolesAbove[]>([]);
  /** Whether this is in a folder the person cannot open, whose roles then cannot be shown. */
  readonly rolesHidden = signal(false);
  /** The roles that reach this from the folders it is in, where they are changed. */
  private readonly inherited = computed(() =>
    inheritedRoles(this.permissions(), this.aboveRoles(), (p) => this.grantsIn(p), roleOrder),
  );
  /** The email address of each person here who has the same name as another. */
  private readonly sharedNameEmails = computed(() => {
    this.i18n.version();
    const owner = this.permissions()?.owner;
    const people = new Map(owner ? [[owner["@id"], owner]] : []);
    for (const { kind, node } of [...this.grantList(), ...this.inherited()])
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
  /** Everyone who has a role given here, by name. */
  readonly grantRows = computed(() => {
    this.i18n.version();
    const changing = this.changing();
    const rows = this.grantList().map((grant) => {
      const name = this.fullName(grant.node);
      const isGroup = grant.kind === "group";
      return {
        grant,
        role: changing?.id === grant.node["@id"] ? changing.role : grant.role,
        name,
        shownName: this.principalName(grant.node),
        email: this.emailOf(grant.node),
        isGroup,
        roleAria: this.i18n.t("Permissions.RoleFor", { name }),
        ownerAria: this.i18n.t("Permissions.MakeOwner", { name }),
        removeAria: this.i18n.t("Permissions.RemoveAccessFor", { name }),
      };
    });
    return rows.sort((a, b) => this.order().compare(a.name, b.name));
  });
  /** Everyone who has a role from a folder this is in, by name. */
  readonly inheritedRows = computed(() =>
    this.inherited()
      .map(({ node, role, kind, from }) => ({
        id: node["@id"],
        name: this.fullName(node),
        shownName: this.principalName(node),
        email: this.emailOf(node),
        isGroup: kind === "group",
        role: this.roleName(role),
        from: this.i18n.t("Permissions.From", { folder: from }),
      }))
      .sort((a, b) => this.order().compare(a.name, b.name)),
  );
  readonly search = new ListSearch(() => {
    const owner = this.permissions()?.owner;
    return [...(owner ? [this.fullName(owner)] : []), ...[...this.grantRows(), ...this.inheritedRows()].map((row) => row.name)];
  }, this.i18n);
  readonly shownGrantRows = computed(() => this.grantRows().filter((row) => this.search.shows(row.name)));
  readonly shownInheritedRows = computed(() => this.inheritedRows().filter((row) => this.search.shows(row.name)));
  /** What the owner checkbox of a user or group does, or why it does nothing. */
  ownerHelp(isGroup: boolean) {
    if (isGroup) return "Permissions.GroupCannotOwn";
    return this.canTransfer ? "Permissions.MakeUserOwner" : "Permissions.OnlyOwnerTransfers";
  }
  /** The version of an artifact that has versions, and its status. Each version has permissions of its own. */
  readonly version = computed(() => {
    this.i18n.version();
    const r = this._resource();
    if (!versioned(r) || !r["pav:version"]) return null;
    return {
      number: r["pav:version"],
      status: r["bibo:status"] ? statusText(r, this.i18n) : "",
      language: statusLanguage(r, this.i18n),
    };
  });
  private readonly sortedOptions = computed(() => {
    this.i18n.version();
    const collator = new Intl.Collator(this.i18n.locale(undefined));
    return this.groups()
      .map((group) => ({
        id: group["@id"],
        name: this.principalName(group),
        label: this.i18n.t("Permissions.GroupSuffix", { name: this.principalName(group) }),
      }))
      .sort((a, b) => collator.compare(a.label, b.label));
  });
  /** The owner and everyone who has a role, who are not offered again. */
  private readonly present = computed(() => {
    const present = new Set(this.grantList().map((g) => g.node["@id"]));
    const owner = this.permissions()?.owner["@id"];
    if (owner !== undefined) present.add(owner);
    return present;
  });
  private readonly optionList = computed(() =>
    this.sortedOptions().filter((option) => !this.present().has(option.id)),
  );
  readonly findUsers = computed(() => this.userSearch.excluding(this.present()));
  /** Someone the picker leaves out because they have a role already, which it then says. */
  readonly leftOut = computed(() => {
    this.i18n.version();
    const owner = this.permissions()?.owner;
    const people = [...(owner ? [owner] : []), ...this.grantList().map((grant) => grant.node)];
    return alreadyListed(
      people.map(this.principalName),
      this.i18n.language,
      (name) => this.i18n.t("Permissions.HasRole", { name }),
      () => this.i18n.t("Permissions.AllHaveRole"),
    );
  });
  get grants(): Grant[] {
    return this.grantList();
  }
  get options() {
    return this.optionList();
  }
  /** The user or group chosen in the picker, unless they have come to have a role. */
  get selectedPerson(): (Principal & { kind: "user" | "group" }) | undefined {
    const id = this.personId;
    if (!id || this.present().has(id)) return undefined;
    const group = this.groups().find((g) => g["@id"] === id);
    if (group) return { ...group, kind: "group" };
    const user = this.userSearch.user(id);
    return user && { ...user, kind: "user" };
  }
  ngOnInit() {
    this.initialized = true;
    void this.load();
  }
  ngAfterViewInit() {
    this.dialog.nativeElement.showModal();
  }
  ngOnDestroy() {
    this.notices.cancel();
    this.stopWaiting();
    this.coordinator.dispose();
    const dialog = this.dialog?.nativeElement;
    if (dialog?.open) dialog.close?.();
    if (this.originalFocus?.isConnected) this.originalFocus.focus();
  }
  /** Close the dialog, asking first when someone chosen in the picker has not been added. */
  async close() {
    if (this.saving()) {
      if (this.overdue())
        this.closedUnfinished.emit(this.i18n.t("Permissions.ClosedWhileSaving", { resource: this.title(this.resource) }));
      return;
    }
    const person = this.canManage && !this.stale() ? this.selectedPerson : undefined;
    if (person) {
      const text = this.i18n.t("Permissions.ConfirmDiscard", {
        name: this.userSearch.label(person),
        role: this.roleName(this.role),
      });
      if (!(await this.confirmed(text))) return;
    }
    this.closed.emit();
  }
  /** Ask first, and give up if what was asked about has changed by the time of the answer. */
  private async confirmed(text: string, heading = "") {
    const decision = this.coordinator.checkpoint();
    const permissions = this.permissions();
    const resource = this.resource;
    const answer = await this.confirmation.confirm(text, "permissions", heading);
    return answer && decision() && this.permissions() === permissions && this.resource === resource;
  }
  private isOwn(grant: Grant) {
    return grant.kind === "user" && grant.node["@id"] === this.api.profile["@id"];
  }
  async load() {
    const operation = this.coordinator.read();
    if (!operation) return;
    const resource = this.resource;
    const refocus = this.focusTaken();
    this.notices.cancel();
    this.notice.set("");
    this.failedChange.set("");
    this.permissions.set(null);
    this.groups.set([]);
    this.busy.set(true);
    this.error.set("");
    this.searchError.set("");
    this.current.set(null);
    this.etag = null;
    try {
      const [report, permissions, groups] = await Promise.all([
        this.api.report(resource, operation.signal),
        this.api.request<Permissions>(
          this.api.path(resource) + "/permissions",
          "GET",
          undefined,
          undefined,
          operation.signal,
        ),
        principalPages<{ groups: Principal[] }>(
          this.api,
          groupDirectory(this.api.config),
          "groups",
          this.i18n.t("Permissions.InvalidResponse"),
          operation.signal,
        ),
      ]);
      if (!operation.current()) return;
      if (
        !validAccessReport(report.data, resource) ||
        !uniquePrincipals(groups.data?.groups) ||
        !validPermissions(permissions.data, groups.data.groups)
      )
        throw new Error(this.i18n.t("Permissions.InvalidResponse"));
      const above = await this.readAbove(report.data, groups.data.groups, operation.signal);
      if (!operation.current()) return;
      this.aboveRoles.set(above.filter((roles) => roles !== null));
      this.rolesHidden.set(above.includes(null));
      this.current.set(report.data);
      this.permissions.set(permissions.data);
      this.etag = permissions.etag;
      this.groups.set(listedGroups(groups.data.groups));
      if (this.personId && !this.selectedPerson) this.selectPerson("");
      if (this.selectedPerson?.specialGroup) this.role = "viewer";
      operation.finish();
      if ((this.canManage || this.canTransfer) && !this.etag?.trim()) {
        this.stale.set(true);
        this.error.set(this.i18n.t("Permissions.NoRevision"));
      }
    } catch (e) {
      if (!operation.current()) return;
      this.current.set(null);
      operation.fail(e);
      this.fail(e);
    } finally {
      if (operation.current()) {
        this.busy.set(false);
        refocus();
      }
    }
  }
  /**
   * The roles on each folder a resource is in, with the nearest first, and null for a folder the person
   * cannot open. The folders that hold every user's own are the system's, and give nobody a role.
   */
  private readAbove(resource: Resource, groups: Principal[], signal: AbortSignal): Promise<(RolesAbove | null)[]> {
    const folders = (resource.pathInfo ?? []).filter(
      (folder) => folder["@id"] !== resource["@id"] && !folder.isRoot && !folder.isSystem,
    );
    return Promise.all(
      folders.reverse().map(async (folder) => {
        if (folder.activeUserCanRead === false) return null;
        try {
          const { data } = await this.api.request<unknown>(
            this.api.path(folder) + "/permissions",
            "GET",
            undefined,
            undefined,
            signal,
          );
          if (!validPermissions(data, groups)) throw new Error(this.i18n.t("Permissions.InvalidResponse"));
          return { from: this.title(folder), permissions: data };
        } catch (e) {
          // It was closed to the person, or deleted, after the report named it.
          if (e instanceof HttpError && (e.status === 403 || e.status === 404)) return null;
          throw e;
        }
      }),
    );
  }
  /**
   * Note focus that loading or a change takes, to return it when they end. Both disable the
   * dialog's controls, and a change can remove the row whose control had focus.
   */
  private focusTaken(preferred?: () => HTMLElement | null | undefined) {
    return focusTakenFrom(this.dialog?.nativeElement, this.injector, preferred);
  }
  private fail(e: unknown) {
    if (!this.coordinator.active) return;
    const changed = e instanceof HttpError && e.status === 412;
    if (changed && !e.deleted) this.error.set(this.i18n.t("Permissions.Changed"));
    else this.error.set(permissionRefusal(e, this.i18n));
    if (changed) this.stale.set(true);
  }
  private revision() {
    if (!this.etag?.trim())
      throw new Error(this.i18n.t("Permissions.NoRevision"));
    return this.etag;
  }
  selectPerson(id: string) {
    this.personId = id;
    this.role = "viewer";
  }
  async add() {
    const resource = this.resource;
    const person = this.selectedPerson;
    if (!person) return;
    if (!this.busy() && !this.stale()) this.picker()?.readyForNext();
    if (
      (await this.save(
        [...this.grants, { node: person, kind: person.kind, role: this.role }],
        this.i18n.t("Permissions.Changes.Add", {
          name: this.userSearch.label(person),
          role: this.roleName(this.role),
        }),
      )) &&
      this.resource === resource
    ) {
      // Someone picked while this was saved is the next to add.
      if (this.personId === person["@id"]) this.personId = "";
      this.reveal(person["@id"]);
    }
  }
  /** Bring the row of someone just added into sight, as far as the field for the next one stays in it. */
  private reveal(id: string) {
    const added = this.grantRows().find(({ grant }) => grant.node["@id"] === id);
    if (added) this.search.reveal(added.name);
    afterNextRender(
      () => {
        const row = this.shownGrantRows().findIndex(({ grant }) => grant.node["@id"] === id);
        showRow(this.grantRowElements()[row]?.nativeElement, this.dialog.nativeElement);
      },
      { injector: this.injector },
    );
  }
  async changeRole(grant: Grant, role: string) {
    const id = grant.node["@id"];
    if (!this.grants.some((g) => g.node["@id"] === id) || this.busy() || this.stale()) return;
    // Only a Manager gives roles, so someone who gives up that role cannot always take it back.
    if (
      this.isOwn(grant) &&
      grant.role === "manager" &&
      role !== "manager" &&
      !(await this.confirmed(
        this.i18n.t("Permissions.ConfirmOwnRole", { resource: this.title(this.resource), role: this.roleName(role) }),
      ))
    )
      return;
    this.changing.set({ id, role });
    try {
      await this.save(
        this.grants.map((g) => (g.node["@id"] === id ? { ...g, role } : g)),
        this.i18n.t("Permissions.Changes.Set", {
          name: this.fullName(grant.node),
          role: this.roleName(role),
        }),
      );
    } finally {
      this.changing.set(null);
    }
  }
  async remove(grant: Grant) {
    const current = this.grants.find(
      (g) => g.kind === grant.kind && g.node["@id"] === grant.node["@id"],
    );
    if (
      !current ||
      !this.coordinator.active ||
      this.busy() ||
      this.stale() ||
      !this.canManage
    )
      return;
    const question = this.isOwn(current)
      ? "Permissions.ConfirmRemoveOwn"
      : current.kind === "group"
        ? "Permissions.ConfirmRemoveGroup"
        : "Permissions.ConfirmRemoveUser";
    const name = this.fullName(current.node);
    if (!(await this.confirmed(this.i18n.t(question, { name, resource: this.title(this.resource) }), "delete")))
      return;
    const index = this.shownGrantRows().findIndex((row) => row.grant.node["@id"] === grant.node["@id"]);
    await this.save(
      this.grants.filter((g) => g.node["@id"] !== grant.node["@id"]),
      this.i18n.t("Permissions.Changes.Remove", { name }),
      () => {
        const buttons = this.dialog?.nativeElement.querySelectorAll<HTMLElement>(
          ".access-list .action-cell button:not(:disabled)",
        );
        return buttons?.length
          ? buttons[Math.max(0, Math.min(index, buttons.length - 1))]
          : null;
      },
    );
  }
  private async save(
    grants: Grant[],
    description: string,
    preferredFocus?: () => HTMLElement | null | undefined,
  ) {
    if (
      !this.coordinator.active ||
      this.busy() ||
      this.stale() ||
      !this.canManage ||
      !this.permissions()
    )
      return false;
    if (
      grants.some(
        (g) =>
          !roleOrder.includes(g.role) ||
          (g.node.specialGroup && g.role !== "viewer"),
      )
    )
      return false;
    const expected: Permissions = {
      owner: { "@id": this.permissions()!.owner["@id"] },
      userPermissions: grants
        .filter((g) => g.kind === "user")
        .map((g) => ({ user: { "@id": g.node["@id"] }, role: g.role })),
      groupPermissions: grants
        .filter((g) => g.kind === "group")
        .map((g) => ({ group: { "@id": g.node["@id"] }, role: g.role })),
    };
    const outcome = await this.write(
      description,
      () =>
        this.api.request<Permissions>(
          this.api.path(this.resource) + "/permissions",
          "PUT",
          expected,
          this.revision(),
        ),
      (actual) => samePermissions(actual, expected),
      preferredFocus,
    );
    // Someone who has just given up their own access has nothing more to do here.
    if (outcome === "access lost")
      this.closed.emit(this.i18n.t("Permissions.AccessLost", { resource: this.title(this.resource) }));
    return outcome === "saved";
  }

  async transfer(grant: Grant) {
    if (
      this.busy() ||
      this.stale() ||
      !this.canTransfer ||
      grant.kind !== "user" ||
      !this.grants.some(
        (g) => g.kind === "user" && g.node["@id"] === grant.node["@id"],
      )
    )
      return;
    const resource = this.resource;
    const name = this.fullName(grant.node);
    const question = this.i18n.t(
      resource.resourceType === "folder" ? "Permissions.ConfirmTransferFolder" : "Permissions.ConfirmTransfer",
      { name, resource: this.title(resource) },
    );
    if (!(await this.confirmed(question)) || !this.canTransfer || this.stale()) return;
    const transferred = await this.write(
      this.i18n.t("Permissions.Changes.Transfer", { name }),
      () =>
        this.api.request<Permissions>(
          this.api.path(this.resource) + "/permissions",
          "PATCH",
          { newOwnerId: grant.node["@id"] },
          this.revision(),
        ),
      (actual) => actual.owner["@id"] === grant.node["@id"],
    );
    if (transferred && this.coordinator.active && this.resource === resource)
      this.closed.emit(
        this.i18n.t("Permissions.Transferred", { name }),
      );
  }
  private stopWaiting() {
    clearTimeout(this.slowTimer);
    clearTimeout(this.overdueTimer);
    this.slow.set(false);
    this.overdue.set(false);
  }
  private async write(
    description: string,
    action: () => Promise<{ data: Permissions; etag: string | null }>,
    acknowledges: (actual: Permissions) => boolean,
    preferredFocus?: () => HTMLElement | null | undefined,
  ): Promise<false | "saved" | "access lost"> {
    const operation = this.coordinator.write();
    if (!operation) return false;
    const resource = this.resource;
    const refocus = this.focusTaken(preferredFocus);
    this.busy.set(true);
    this.error.set("");
    this.notices.cancel();
    this.notice.set("");
    this.failedChange.set("");
    this.slowTimer = setTimeout(() => this.slow.set(true), slowSave);
    this.overdueTimer = setTimeout(() => this.overdue.set(true), overdueSave);
    let saved = false;
    let accessLost = false;
    try {
      const reply = await action();
      if (!operation.current()) return false;
      if (
        !validPermissions(reply.data, this.groups()) ||
        !acknowledges(reply.data)
      )
        throw new Error(this.i18n.t("Permissions.InvalidResponse"));
      this.permissions.set(reply.data);
      this.etag = reply.etag;
      saved = true;
      this.notices.show(this.i18n.t("Permissions.Saved"));
      // Keep the existing layout while all mutation controls remain disabled.
      // Apply refreshed privileges atomically, including a genuine self-demotion.
      const report = await this.api.report(resource);
      if (!operation.current()) return false;
      if (!validAccessReport(report.data, resource))
        throw new Error(this.i18n.t("Permissions.InvalidResponse"));
      this.current.set(report.data);
      if ((this.canManage || this.canTransfer) && !this.etag?.trim())
        throw new Error(this.i18n.t("Permissions.NoRevision"));
      operation.finish();
    } catch (e) {
      // A completed write may have revoked access. Never enable stale privileges
      // if their refresh fails; require an explicit permissions reload instead.
      if (!operation.current()) return false;
      if (saved) this.current.set(null);
      operation.fail(e);
      accessLost = saved && e instanceof HttpError && e.status === 403;
      if (!accessLost) this.fail(e);
      // Only a refusal is known not to have been written. A lost or unreadable reply, a timeout
      // or a server error may hide a committed change, which the reload it requires will show.
      if (!saved && e instanceof HttpError && !uncertainWrite(e))
        this.failedChange.set(description);
    } finally {
      this.stopWaiting();
      if (operation.current()) {
        this.busy.set(false);
        refocus();
      }
    }
    if (!saved) return false;
    return accessLost ? "access lost" : "saved";
  }
}
