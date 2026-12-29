import { ChangeUnderWay } from "./change-under-way";
import { groupDirectory, principalPages } from "./principal-pages";
import { UserSearch } from "./user-search";
import { RevisionCoordinator } from "./revision-coordinator";
import { uncertainWrite, writeRequiresRecovery } from "./write-failure";
import { Operation } from "./operation-coordinator";
import {
  sameMembers,
  validGroup,
  validGroups,
  validMembers,
} from "./group-validation";
import { Tooltip } from "./tooltip";
import { Toast } from "./toast";
import { WorkspaceReturn } from "./workspace-return";
import { Confirmation } from "./confirmation";
import {
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  HostListener,
  Injector,
  OnInit,
  OnDestroy,
  afterNextRender,
  computed,
  inject,
  signal,
  viewChild,
} from "@angular/core";
import { takeUntilDestroyed } from "@angular/core/rxjs-interop";
import { NoticeRepeater } from "./notice-repeater";
import { FormsModule } from "@angular/forms";
import { TranslatePipe } from "@ngx-translate/core";
import { Backend, HttpError } from "./backend.service";
import { NgTemplateOutlet } from "@angular/common";
import { Icon } from "./icon";
import { groupLabel } from "./group-label";
import { GroupPicker, PickerOption } from "./group-picker";
import { groupRefusal, refusedGroupName } from "./group-refusal";
import { GROUP_PARAM, TAB_PARAM } from "./group-route";
import { alreadyListed, nameMatches } from "./folded";
import { listingAddress } from "./listing-return";
import { nonempty, record } from "./access-validation";
import { I18n } from "./i18n";
import { ServerLanguage } from "./server-text";
import { emailsForSharedNames } from "./shared-names";
import { StatusRegion } from "./status-region";
import { returnFocus } from "./focus-return";
import { showRow } from "./show-row";
import { ParamMap, Router } from "@angular/router";
import { TabList } from "./tab-list";
import { AppHeader } from "./app-header";
export interface Group {
  "@id": string;
  "schema:name": string;
  "schema:description"?: string;
  specialGroup?: boolean | string;
}
export interface GroupUser {
  "@id": string;
  "schema:name"?: string;
  firstName?: string;
  lastName?: string;
  /** Given in a member list, which only a group's administrators read. */
  email?: string;
}
/** A person by name alone, which is what a member is told of who runs a group. */
type Named = Partial<GroupUser>;
export interface Member {
  user: GroupUser;
  administrator: boolean;
  member: boolean;
}
export interface CallerMembership {
  member: boolean;
  administrator: boolean;
}
type Tab = "manage" | "create" | "delete";
/** What a write changes, which says where the page shows that it is under way. */
const changes = {
  details: "details",
  create: "create",
  members: "members",
  delete: "delete",
  leave: "leave",
} as const;
type Change = keyof typeof changes;
/** How long a write runs before the page says so. Most end sooner. */
const slowWrite = 400;
/** The most members a list holds without a search of its own. */
export const memberSearchThreshold = 10;
export const groupName = (g: Group, i18n: Pick<I18n, "t">) =>
  g.specialGroup ? i18n.t("Common.Everyone") : g["schema:name"];
export const userName = (u: Named, i18n: Pick<I18n, "t">) =>
  [u.firstName, u.lastName].filter(Boolean).join(" ") ||
  u["schema:name"]?.trim() ||
  i18n.t("Common.UnnamedUser");
@Component({
  selector: "cedar-groups-page",
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    AppHeader,
    Tooltip,
    Toast,
    TabList,
    WorkspaceReturn,
    FormsModule,
    NgTemplateOutlet,
    Icon,
    GroupPicker,
    TranslatePipe,
    ServerLanguage,
    StatusRegion,
  ],
  styleUrl: "./groups.scss",
  templateUrl: "./groups.html",
})
export class Groups implements OnInit, OnDestroy {
  private readonly i18n = inject(I18n);
  private readonly injector = inject(Injector);
  /** The page's element, which a page built without one, as in a unit test, lacks. */
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef, {
    optional: true,
  });
  private readonly router = inject(Router);
  /** A search from the header lists its results in Workspace. */
  searchWorkspace(search: string) {
    void this.router.navigate(["/dashboard"], search ? { queryParams: { search } } : {});
  }
  readonly confirmation = inject(Confirmation);
  readonly api = inject(Backend);
  readonly loading = signal(true);
  readonly ready = signal(false);
  readonly busy = signal(false);
  readonly error = signal("");
  /** Why the last search for a user to add failed. */
  readonly searchError = signal("");
  readonly recoveryGroup = signal<Group | null>(null);
  /** A name another group has can be corrected and sent again without a reload. */
  readonly coordinator = new RevisionCoordinator(
    (error) => writeRequiresRecovery(error) && !refusedGroupName(error),
  );
  readonly stale = this.coordinator.reloadRequired;
  /** Whether a change is being saved, during which the next member can be looked up. */
  readonly writing = computed(() => this.coordinator.phase() === "write");
  private readonly memberPicker = viewChild<GroupPicker>("memberPicker");
  readonly uncertainCreation = signal(false);
  readonly notice = signal("");
  private readonly notices = new NoticeRepeater(this.notice);
  /**
   * What the page's status region says when a write succeeds: the outcome, such as "Group created."
   * or "Sam Curator added to the group." It is cleared when a write begins, so the same outcome
   * twice is said twice. A failure says nothing here, since its alert says it.
   */
  readonly announcement = signal("");
  private readonly announcements = new NoticeRepeater(this.announcement);
  readonly groups = signal<Group[]>([]);
  readonly selected = signal<Group | null>(null);
  readonly members = signal<Member[] | null>(null);
  /** Who runs the open group, for a member who may not see its member list. */
  private readonly administrators = signal<Named[] | null>(null);
  readonly callerMembership = signal<CallerMembership | null>(null);
  readonly restricted = signal(false);
  readonly selecting = signal(false);
  /** The person's own relationships to groups, by identifier, or nothing when the server did not say. */
  private readonly own = signal<ReadonlyMap<string, CallerMembership> | null>(null);
  /** The group the address names. */
  private wanted = "";
  /** What a write that is taking a while changes, for the page to say that it is under way. */
  readonly saving = signal<Change | "">("");
  private savingTimer?: ReturnType<typeof setTimeout>;
  private readonly change = new ChangeUnderWay();
  /** What the person typed to find a member. */
  readonly memberQuery = signal("");
  constructor() {
    this.router.routerState.root.queryParamMap
      .pipe(takeUntilDestroyed())
      .subscribe((map) => void this.follow(map));
  }
  groupEtag: string | null = null;
  memberEtag: string | null = null;
  ngOnDestroy() {
    this.notices.cancel();
    this.announcements.cancel();
    this.coordinator.dispose();
    clearTimeout(this.savingTimer);
  }
  private readonly _activeTab = signal<Tab>("manage");
  get activeTab(): Tab {
    return this._activeTab();
  }
  set activeTab(value: Tab) {
    this._activeTab.set(value);
  }
  private readonly _createdGroup = signal<Group | null>(null);
  get createdGroup(): Group | null {
    return this._createdGroup();
  }
  set createdGroup(value: Group | null) {
    this._createdGroup.set(value);
  }
  private readonly sortedGroups = computed(() => {
    this.i18n.version();
    const collator = new Intl.Collator(this.i18n.locale(undefined));
    return [...this.groups()].sort((a, b) =>
      collator.compare(this.groupName(a), this.groupName(b)),
    );
  });
  private option(g: Group): PickerOption {
    const name = groupLabel(this.groupName(g), !!g.specialGroup, this.i18n);
    const description = g["schema:description"]?.trim();
    return { id: g["@id"], name, label: description ? name + " - " + description : name };
  }
  private readonly groupOptionList = computed(() => {
    this.i18n.version();
    return this.sortedGroups().map((g) => this.option(g));
  });
  /** The person's own groups, each with their role, offered before anything is typed. */
  private readonly ownGroupList = computed(() => {
    this.i18n.version();
    const own = this.own();
    return this.sortedGroups()
      .filter((g) => !g.specialGroup && own?.has(g["@id"]))
      .map((g) => ({
        ...this.option(g),
        note: this.i18n.t(
          own?.get(g["@id"])?.administrator ? "Groups.RoleAdministrator" : "Groups.RoleMember",
        ),
      }));
  });
  get ownGroups() {
    return this.ownGroupList();
  }
  private deletable(g: Group) {
    const own = this.own();
    return !g.specialGroup && (!own || !!own.get(g["@id"])?.administrator);
  }
  /** The groups the person may delete. A server that does not say which are theirs leaves all but Everyone. */
  readonly deleteOptions = computed(() => {
    this.i18n.version();
    return this.sortedGroups()
      .filter((g) => this.deletable(g))
      .map((g) => this.option(g));
  });
  readonly ownDeletable = computed(() => {
    const deletable = new Set(this.deleteOptions().map((option) => option.id));
    return this.ownGroupList().filter((option) => deletable.has(option.id));
  });
  /** Says why a group the text matches is not offered for deletion. */
  readonly notDeletable = computed(() => {
    this.i18n.version();
    const why = () => this.i18n.t("Groups.DeleteIntro");
    return alreadyListed(
      this.sortedGroups()
        .filter((g) => !this.deletable(g))
        .map((g) => this.groupName(g)),
      this.i18n.language,
      why,
      why,
    );
  });
  private readonly memberIds = computed(
    () => new Set((this.members() ?? []).map((m) => m.user["@id"])),
  );
  readonly findUsers = computed(() => this.userSearch.excluding(this.memberIds()));
  /** Says why a user the text matches is not offered, when they are in the group already. */
  readonly alreadyMember = computed(() => {
    this.i18n.version();
    return alreadyListed(
      (this.members() ?? []).map((m) => this.userName(m.user)),
      this.i18n.language,
      (name) => this.i18n.t("Groups.AlreadyMember", { name }),
      () => this.i18n.t("Groups.AllMembers"),
    );
  });
  private readonly adminCount = computed(
    () => (this.members() ?? []).filter((u) => u.administrator).length,
  );
  get groupOptions() {
    return this.groupOptionList();
  }
  /** Open a group through its address, which Back, a refresh and a shared link then keep. */
  async chooseGroup(id: string) {
    const group = this.groups().find((g) => g["@id"] === id);
    if (!group) return;
    if (id !== this.wanted) await this.navigate(id);
    // The group already open is read again, and what was typed in it stays.
    else await this.select(group);
  }
  private navigate(id: string, replaceUrl = false) {
    const tab = this.activeTab;
    return this.router.navigate([], {
      queryParams: { [TAB_PARAM]: tab === "manage" ? null : tab, [GROUP_PARAM]: id || null },
      queryParamsHandling: "merge",
      replaceUrl,
    });
  }
  /** Show the tab and the group the address names. */
  private async follow(map: ParamMap) {
    const tab = map.get(TAB_PARAM);
    this.showTab(tab === "create" || tab === "delete" ? tab : "manage");
    const id = map.get(GROUP_PARAM) ?? "";
    if (id === this.wanted) return;
    this.wanted = id;
    if (this.ready()) await this.open(id);
  }
  private async open(id: string) {
    if (id === (this.selected()?.["@id"] ?? "")) return;
    if (id)
      return this.load(
        this.groups().find((g) => g["@id"] === id) ?? { "@id": id, "schema:name": "" },
      );
    // The address names no group, so one being read is no longer wanted either.
    const operation = this.coordinator.read();
    if (!operation) return;
    this.close();
    this.selecting.set(false);
    this.error.set("");
    this.recoveryGroup.set(null);
    operation.finish();
  }
  private close() {
    this.selected.set(null);
    this.members.set(null);
    this.administrators.set(null);
    this.callerMembership.set(null);
    this.groupEtag = this.memberEtag = null;
    this.newMember = "";
    this.memberQuery.set("");
  }
  async selectTab(tab: Tab) {
    if (!this.coordinator.active || this.busy() || this.selecting() || tab === this.activeTab)
      return;
    this.showTab(tab);
    await this.navigate(this.wanted, true);
  }
  private showTab(tab: Tab) {
    if (tab === this.activeTab) return;
    this.coordinator.invalidateDecisions();
    this.activeTab = tab;
    this.dropError();
    this.searchError.set("");
  }
  /** Drop an error that was only about what the person has since left or corrected. One that asks for a reload stays. */
  dropError() {
    if (this.ready() && !this.recoveryGroup() && !this.stale() && !this.uncertainCreation())
      this.error.set("");
  }
  /** Whether the details of the open group were changed and not saved. */
  readonly dirty = computed(() => {
    const g = this.selected();
    return (
      !!g &&
      (this.editName.trim() !== this.groupName(g) ||
        this.editDescription.trim() !== (g["schema:description"] ?? "").trim())
    );
  });
  private readonly unsaved = computed(() => this.canAdminComputed() && this.dirty());
  /** Whether the name was emptied, which keeps Save disabled. */
  readonly nameMissing = computed(() => this.canAdminComputed() && !this.editName.trim());
  /** For a browser that cannot size the box to its text, which then counts only the lines typed. */
  readonly descriptionRows = computed(() => {
    const text =
      this.activeTab === "delete"
        ? (this.selected()?.["schema:description"] ?? "")
        : this.editDescription;
    return Math.min(8, text.split("\n").length);
  });
  /**
   * Whether the open group may be left, for the group `id` or, when that is null, for another page.
   * A write under way ends first. When its answer is overdue, the person may leave the page without it.
   */
  async mayLeave(id: string | null) {
    if (id !== null) await this.change.ended;
    else if (!(await this.change.inTime())) return this.confirmation.confirm(this.i18n.t("Common.LeaveWhileSaving"));
    if (id === this.wanted) return true;
    if (!(await this.mayDiscardDetails()) || !(await this.mayDiscardMember())) return false;
    return (
      id !== null ||
      !this.newName.trim() ||
      this.confirmation.confirm(this.i18n.t("Groups.DiscardNewName", { name: this.newName.trim() }))
    );
  }
  /** Ask before what was typed in the open group is lost. */
  private async mayDiscardDetails() {
    const g = this.selected();
    return (
      !g ||
      !this.unsaved() ||
      this.confirmation.confirm(this.i18n.t("Groups.DiscardChanges", { name: this.groupName(g) }))
    );
  }
  /** The user chosen to be added to the open group and not added. */
  private get chosenMember() {
    const user = this.canAdmin ? this.userSearch.user(this.newMember) : undefined;
    return user && !this.memberIds().has(user["@id"]) ? user : undefined;
  }
  /** Ask before a user chosen and not added is forgotten. */
  private async mayDiscardMember() {
    const g = this.selected();
    const user = this.chosenMember;
    return (
      !g ||
      !user ||
      this.confirmation.confirm(
        this.i18n.t("Groups.DiscardMember", { name: this.userSearch.label(user), group: this.groupName(g) }),
      )
    );
  }
  @HostListener("window:beforeunload", ["$event"]) beforeUnload(event: BeforeUnloadEvent) {
    if (this.unsaved() || this.chosenMember || this.newName.trim() || this.busy()) {
      event.preventDefault();
      event.returnValue = "";
    }
  }
  back() {
    void this.router.navigateByUrl(listingAddress());
  }
  private readonly _newName = signal("");
  get newName(): string {
    return this._newName();
  }
  set newName(value: string) {
    this._newName.set(value);
  }
  private readonly _editName = signal("");
  get editName(): string {
    return this._editName();
  }
  set editName(value: string) {
    this._editName.set(value);
  }
  private readonly _editDescription = signal("");
  get editDescription(): string {
    return this._editDescription();
  }
  set editDescription(value: string) {
    this._editDescription.set(value);
  }
  private readonly _newMember = signal("");
  get newMember(): string {
    return this._newMember();
  }
  set newMember(value: string) {
    this._newMember.set(value);
  }
  readonly groupName = (g: Group) => groupName(g, this.i18n);
  readonly userName = (u: Named) => userName(u, this.i18n);
  private readonly userSearch = new UserSearch<GroupUser>(
    this.api,
    this.userName,
    () => this.i18n.t("Groups.InvalidResponse"),
    () => this.i18n.language,
  );
  /** The email address of each member whose name another member has too, by identifier. */
  private readonly sharedNameEmails = computed(() => {
    this.i18n.version();
    return emailsForSharedNames(
      (this.members() ?? []).map(({ user }) => user),
      this.userName,
    );
  });
  /** A member's name, with the email address when another member has the same name. */
  private memberName({ user }: Member) {
    const email = this.sharedNameEmails().get(user["@id"]);
    return email ? `${this.userName(user)} (${email})` : this.userName(user);
  }
  readonly memberRows = computed(() => {
    this.i18n.version();
    const list = this.members();
    if (!list) return [];
    const admins = this.adminCount();
    const order = new Intl.Collator(this.i18n.locale(undefined));
    const rows = list.map((member) => {
      const name = this.memberName(member);
      const isOnly = member.administrator && admins === 1;
      return {
        member,
        name,
        shownName: this.userName(member.user),
        email: this.sharedNameEmails().get(member.user["@id"]) ?? "",
        isOnlyAdmin: isOnly,
        isAdminAria: this.i18n.t("Groups.IsAdministrator", { name }),
        removeAria: this.i18n.t("Groups.RemoveMember", { name }),
      };
    });
    return rows.sort((a, b) => order.compare(a.name, b.name));
  });
  /** Whether the list is long enough to search, or is being searched. */
  readonly searchesMembers = computed(
    () => this.memberRows().length > memberSearchThreshold || !!this.memberQuery(),
  );
  readonly shownRows = computed(() => {
    const language = this.i18n.language;
    const text = this.memberQuery().trim();
    return text ? this.memberRows().filter((row) => nameMatches(row.name, text, language)) : this.memberRows();
  });
  readonly memberCount = computed(() => {
    this.i18n.version();
    const count = this.memberRows().length;
    const shown = this.shownRows().length;
    return this.memberQuery().trim() ? this.i18n.t("Groups.MembersShown", { shown, count }) : String(count);
  });
  readonly assignAnotherLabel = computed(() => {
    this.i18n.version();
    return this.i18n.t("Groups.AssignAnother");
  });
  get base() {
    return this.api.config.groupRestAPI.replace(/\/$/, "") + "/groups";
  }
  path(g: Group) {
    return this.base + "/" + encodeURIComponent(g["@id"]);
  }
  get filteredGroups() {
    return this.sortedGroups();
  }
  private readonly canAdminComputed = computed(() => {
    const g = this.selected();
    return (
      !!g &&
      !g.specialGroup &&
      !this.selecting() &&
      !!this.members()?.some(
        (m) => m.administrator && m.user["@id"] === this.api.profile["@id"],
      )
    );
  });
  get canAdmin() {
    return this.canAdminComputed();
  }
  /** Their names in order, or nothing when the page was not told any. */
  readonly administratorNames = computed(() => {
    this.i18n.version();
    const order = new Intl.Collator(this.i18n.locale(undefined));
    return (this.administrators() ?? []).map(this.userName).sort(order.compare);
  });
  /** Whether the person can leave the open group. Whoever runs one gives that up in its member list first. */
  readonly canLeave = computed(() => {
    const membership = this.callerMembership();
    return (
      !!this.selected() &&
      !this.selected()?.specialGroup &&
      !this.selecting() &&
      !!membership?.member &&
      !membership.administrator
    );
  });
  get membershipMessage() {
    const membership = this.callerMembership();
    if (!membership) return "Groups.ViewOnly";
    if (membership.administrator) return "Groups.AdministratorStatus";
    return membership.member ? "Groups.MemberViewOnly" : "Groups.NonMember";
  }
  private ownMembership(members: Member[]): CallerMembership {
    const self = members.find((m) => m.user["@id"] === this.api.profile["@id"]);
    return {
      member: self?.member ?? false,
      administrator: self?.administrator ?? false,
    };
  }
  private async readCallerMembership(
    g: Group,
    signal?: AbortSignal,
  ): Promise<CallerMembership | null> {
    try {
      const { data } = await this.api.request<CallerMembership>(
        this.path(g) + "/membership/me",
        "GET",
        undefined,
        undefined,
        signal,
      );
      return typeof data?.member === "boolean" &&
        typeof data?.administrator === "boolean"
        ? { member: data.member, administrator: data.administrator }
        : null;
    } catch {
      // Older servers have no endpoint. Failed or denied reads establish no relationship.
      return null;
    }
  }
  private async readAdministrators(g: Group, signal?: AbortSignal): Promise<Named[] | null> {
    try {
      const { data } = await this.api.request<unknown>(
        this.path(g) + "/administrators",
        "GET",
        undefined,
        undefined,
        signal,
      );
      const names = record(data) ? data["administrators"] : null;
      const text = (value: unknown) => value == null || typeof value === "string";
      const named = (value: unknown): value is Named =>
        record(value) && text(value["firstName"]) && text(value["lastName"]);
      return Array.isArray(names) && names.every(named) ? names : null;
    } catch {
      // Older servers have no such list. The page then says only that the member list is hidden.
      return null;
    }
  }
  onlyAdmin(m: Member) {
    return m.administrator && this.adminCount() === 1;
  }
  async ngOnInit() {
    const operation = this.coordinator.read();
    if (!operation) return;
    this.loading.set(true);
    this.ready.set(false);
    this.error.set("");
    this.searchError.set("");
    try {
      if (!(await this.api.init()) || !operation.current()) return;
      const [groups, own] = await Promise.all([
        principalPages<{ groups: Group[] }>(
          this.api,
          groupDirectory(this.api.config),
          "groups",
          this.i18n.t("Groups.InvalidResponse"),
          operation.signal,
        ),
        this.readOwnGroups(operation.signal),
      ]);
      if (!operation.current()) return;
      if (!validGroups(groups.data?.groups))
        throw new Error(this.i18n.t("Groups.InvalidResponse"));
      this.groups.set(groups.data.groups);
      this.own.set(own);
      if (
        this.createdGroup &&
        !groups.data.groups.some((g) => g["@id"] === this.createdGroup!["@id"])
      )
        this.createdGroup = null;
      this.ready.set(true);
      this.uncertainCreation.set(false);
      this.close();
      this.recoveryGroup.set(null);
      operation.finish();
    } catch (e) {
      if (!operation.current()) return;
      operation.fail(e);
      this.fail(e);
    } finally {
      if (operation.current()) {
        if (this.coordinator.phase() === "read") operation.finish();
        this.loading.set(false);
      }
    }
    if (this.ready() && this.wanted) await this.open(this.wanted);
  }
  private async readOwnGroups(signal: AbortSignal) {
    try {
      const { data } = await this.api.request<unknown>(
        this.base + "/membership/me",
        "GET",
        undefined,
        undefined,
        signal,
      );
      if (!record(data) || !Array.isArray(data["groups"])) return null;
      const own = new Map<string, CallerMembership>();
      for (const group of data["groups"] as unknown[])
        if (record(group) && nonempty(group["@id"]))
          own.set(group["@id"], {
            member: group["member"] === true,
            administrator: group["administrator"] === true,
          });
      return own;
    } catch {
      // Older servers have no such list. The page then offers no groups before a search.
      return null;
    }
  }
  /** Keep the list of the person's own groups in step with what the page has read or changed. */
  private noteOwn(id: string, membership: CallerMembership | null) {
    this.own.update((own) => {
      if (!own) return own;
      const next = new Map(own);
      if (membership?.member || membership?.administrator) next.set(id, membership);
      else next.delete(id);
      return next;
    });
  }
  /** `name` is the group's name as a refused change would have it. */
  private fail(e: unknown, recoveryGroup: Group | null = null, name = "") {
    this.error.set(groupRefusal(e, this.i18n, name));
    this.recoveryGroup.set(recoveryGroup);
    if (e instanceof HttpError && e.status === 412) this.stale.set(true);
  }
  async select(g: Group) {
    if (!this.coordinator.active || this.busy()) return;
    await this.load(g);
  }
  private async load(g: Group, parent?: Operation) {
    const operation = parent ?? this.coordinator.read();
    if (!operation) return;
    const focused = document.activeElement;
    this.callerMembership.set(null);
    const previous = this.selected();
    const again = previous?.["@id"] === g["@id"];
    // Preserve only edited fields; untouched fields adopt the recovered server baseline.
    const draftName =
      again && this.editName !== this.groupName(previous!)
        ? this.editName
        : undefined;
    const draftDescription =
      again &&
      this.editDescription !== (previous!["schema:description"] || "")
        ? this.editDescription
        : undefined;
    if (!again) {
      this.close();
      this.stale.set(false);
      this.restricted.set(false);
    }
    this.selecting.set(true);
    this.error.set("");
    this.searchError.set("");
    this.recoveryGroup.set(null);
    this.newMember = "";
    try {
      const detail = await this.api.request<Group>(
        this.path(g),
        "GET",
        undefined,
        undefined,
        operation.signal,
      );
      if (!operation.current()) return;
      if (!validGroup(detail.data) || detail.data["@id"] !== g["@id"])
        throw new Error(this.i18n.t("Groups.InvalidResponse"));
      let members: Member[] | null = null;
      let memberEtag: string | null = null;
      let membership: CallerMembership | null = null;
      const own = this.own();
      let restricted = !!detail.data.specialGroup;
      // When the directory already told us the caller is not an administrator of this group,
      // check self-membership first rather than provoking a guaranteed 403 on `/users`.
      if (!restricted && own !== null && !own.get(g["@id"])?.administrator) {
        membership = await this.readCallerMembership(g, operation.signal);
        if (!operation.current()) return;
        if (!membership?.administrator) restricted = true;
      }
      if (!restricted) {
        try {
          const roster = await this.api.request<{ users: Member[] }>(
            this.path(g) + "/users",
            "GET",
            undefined,
            undefined,
            operation.signal,
          );
          if (!operation.current()) return;
          if (!validMembers(roster.data?.users))
            throw new Error(this.i18n.t("Groups.InvalidResponse"));
          memberEtag = roster.etag;
          members = roster.data.users;
        } catch (e) {
          if (!operation.current()) return;
          if (e instanceof HttpError && e.status === 403) restricted = true;
          else this.fail(e, g);
        }
      }
      // An authorized roster already establishes our relationship. Otherwise ask only about self.
      if (members) {
        membership = this.ownMembership(members);
      } else if (membership === null) {
        membership = await this.readCallerMembership(g, operation.signal);
      }
      const administrators =
        !members && !detail.data.specialGroup && membership?.member && !membership.administrator
          ? await this.readAdministrators(g, operation.signal)
          : null;
      if (!operation.current()) return;
      this.callerMembership.set(membership);
      this.administrators.set(administrators);
      if (membership) this.noteOwn(g["@id"], membership);
      this.selected.set(detail.data);
      this.members.set(members);
      this.memberEtag = memberEtag;
      this.restricted.set(restricted);

      this.groups.update((groups) =>
        groups.map((value) =>
          value["@id"] === g["@id"] ? detail.data : value,
        ),
      );
      this.groupEtag = detail.etag;
      this.editName = draftName ?? this.groupName(detail.data);
      this.editDescription =
        draftDescription ?? detail.data["schema:description"] ?? "";
      if (!this.error()) {
        if (!parent) operation.finish();
        else this.stale.set(false);
        if (
          members?.some(
            (m) => m.administrator && m.user["@id"] === this.api.profile["@id"],
          ) &&
          (!this.groupEtag?.trim() || !this.memberEtag?.trim())
        ) {
          this.stale.set(true);
          this.fail(new Error(this.i18n.t("Groups.NoRevision")), g);
        }
      } else if (!parent) operation.fail(new Error(this.error()));
    } catch (e) {
      if (operation.current()) {
        if (!parent) operation.fail(e);
        if (e instanceof HttpError && e.status === 404) {
          this.groups.update((groups) =>
            groups.filter((value) => value["@id"] !== g["@id"]),
          );
          this.noteOwn(g["@id"], null);
          if (this.createdGroup?.["@id"] === g["@id"]) this.createdGroup = null;
          if (this.selected()?.["@id"] === g["@id"]) this.close();
          this.fail(e);
        } else this.fail(e, g);
      }
    } finally {
      if (operation.current()) {
        this.selecting.set(false);
        // A write gives back the focus it took itself.
        if (!parent && focused && focused !== document.body)
          returnFocus(focused, () => this.firstControl(focused), this.injector);
      }
    }
  }
  private requireEtag(value: string | null) {
    if (!value?.trim()) {
      this.stale.set(true);
      throw new Error(this.i18n.t("Groups.NoRevision"));
    }
    return value;
  }
  /**
   * The first control a person can use in the form that holds `focused`, and otherwise in the open
   * tab. Creating a group or adding a member empties the form's field, which leaves its button
   * disabled, so focus goes to that field for the next.
   */
  private firstControl(focused: Element | null) {
    const usable = (root: Element | null | undefined) =>
      root?.querySelector<HTMLElement>(
        "input:not(:disabled), textarea:not(:disabled), button:not(:disabled)",
      );
    const form = focused?.isConnected ? focused.closest("form") : null;
    return (
      usable(form) ??
      usable(this.host?.nativeElement.querySelector("[role=tabpanel]"))
    );
  }
  /**
   * Run the write `action`, which makes the `change`, then show `message` and say `spoken`. A write disables the page's
   * controls, which takes focus from the one that had it, and can remove that control. Focus goes
   * back to it, and otherwise where `refocus` says, before the first control of the form it was in
   * or of the open tab.
   */
  private async write(
    change: Change,
    action: (operation: Operation) => Promise<void>,
    message: string,
    needsRevision = true,
    spoken = message,
    refocus?: () => HTMLElement | null | undefined,
  ) {
    if (this.busy() || this.selecting() || (needsRevision && this.stale()))
      return;
    const previousReload = this.stale();
    const previousRecoveryGroup = this.recoveryGroup();
    const operation = this.coordinator.write(!needsRevision);
    if (!operation) return;
    const focused = document.activeElement;
    // The name sent. The next group's name can be typed before the answer comes.
    const name = change === "create" ? this.newName : this.editName;
    this.busy.set(true);
    this.savingTimer = setTimeout(() => this.saving.set(change), slowWrite);
    const ended = this.change.begin();
    this.error.set("");
    this.recoveryGroup.set(null);
    this.notices.cancel();
    this.announcements.cancel();
    this.notice.set("");
    this.announcement.set("");
    try {
      await action(operation);
      if (!operation.current()) return;
      operation.finish();
      if (!this.error()) {
        this.notices.show(message);
        this.announcements.show(spoken);
      }
    } catch (e) {
      if (!operation.current()) return;
      operation.fail(e);
      if (!needsRevision) {
        this.uncertainCreation.set(uncertainWrite(e));
        this.stale.set(previousReload);
      }
      const needsReload = needsRevision && this.stale();
      this.fail(
        e,
        needsReload ? this.selected() : !needsRevision ? previousRecoveryGroup : null,
        name.trim(),
      );
    } finally {
      clearTimeout(this.savingTimer);
      this.saving.set("");
      ended();
      if (operation.current()) {
        this.busy.set(false);
        // Focus that was on the page itself, as a pointer leaves it in some browsers, was not taken.
        if (focused && focused !== document.body)
          returnFocus(
            focused,
            () => refocus?.() ?? this.firstControl(focused),
            this.injector,
          );
      }
    }
  }
  async create() {
    const name = this.newName.trim();
    if (!name || this.uncertainCreation()) return;
    // The group made takes the place of the one open.
    if (!(await this.mayDiscardDetails()) || !(await this.mayDiscardMember())) return;
    // The name stays selected while the group is made, so that the next one typed takes its place.
    const field = document.activeElement;
    if (field instanceof HTMLInputElement && field.id === "new-group-name") field.select();
    await this.write(
      changes.create,
      async (operation) => {
        const r = await this.api.request<Group>(this.base, "POST", {
          "schema:name": name,
          "schema:description": "",
        });
        if (!operation.current()) return;
        if (!validGroup(r.data))
          throw new Error(this.i18n.t("Groups.InvalidResponse"));
        this.groups.update((gs) => [
          ...gs.filter((g) => g["@id"] !== r.data["@id"]),
          r.data,
        ]);
        this.createdGroup = r.data;
        if (this.newName.trim() === name) this.newName = "";
        await this.load(r.data, operation);
        if (operation.current()) this.address(r.data["@id"]);
      },
      this.i18n.t("Groups.Created"),
      false,
    );
  }
  /** Name in the address the group the page already shows, or none. */
  private address(id: string, replaceUrl = false) {
    this.wanted = id;
    void this.navigate(id, replaceUrl);
  }
  async save() {
    const g = this.selected();
    if (!g || !this.canAdmin || !this.editName.trim()) return;
    const body = {
      "schema:name": this.editName.trim(),
      "schema:description": this.editDescription.trim(),
    };
    await this.write(changes.details, async (operation) => {
      const r = await this.api.request<Group>(
        this.path(g),
        "PUT",
        body,
        this.requireEtag(this.groupEtag),
      );
      if (!operation.current()) return;
      if (
        !validGroup(r.data) ||
        r.data["@id"] !== g["@id"] ||
        r.data["schema:name"] !== body["schema:name"] ||
        (r.data["schema:description"] !== undefined &&
          r.data["schema:description"] !== body["schema:description"])
      )
        throw new Error(this.i18n.t("Groups.InvalidResponse"));
      this.groupEtag = r.etag;
      const current = { ...g, ...body, ...r.data };
      this.selected.set(current);
      if (this.createdGroup?.["@id"] === current["@id"])
        this.createdGroup = current;
      this.groups.update((gs) =>
        gs.map((v) => (v["@id"] === g["@id"] ? current : v)),
      );
      this.requireEtag(this.groupEtag);
    }, this.i18n.t("Groups.DetailsSaved"));
  }
  async remove() {
    const decision = this.coordinator.checkpoint();
    const tab = this.activeTab;
    const g = this.selected();
    if (
      !g ||
      !this.canAdmin ||
      this.busy() ||
      !(await this.confirmation.confirm(
        this.i18n.t("Groups.ConfirmDelete", { name: this.groupName(g) }),
        "groups",
        "delete",
      ))
    )
      return;
    if (
      !decision() ||
      this.activeTab !== tab ||
      this.selected() !== g ||
      !this.canAdmin ||
      this.busy()
    )
      return;
    await this.write(changes.delete, async (operation) => {
      await this.api.request(
        this.path(g),
        "DELETE",
        undefined,
        this.requireEtag(this.groupEtag),
      );
      if (!operation.current()) return;
      this.groups.update((gs) => gs.filter((v) => v["@id"] !== g["@id"]));
      this.noteOwn(g["@id"], null);
      this.close();
      if (this.createdGroup?.["@id"] === g["@id"]) this.createdGroup = null;
      // A deleted group's address would lead nowhere, so another takes its place.
      this.address("", true);
    }, this.i18n.t("Groups.Deleted"));
  }
  /** End the person's own membership of the open group. */
  async leave() {
    const decision = this.coordinator.checkpoint();
    const tab = this.activeTab;
    const g = this.selected();
    if (
      !g ||
      !this.canLeave() ||
      this.busy() ||
      !(await this.confirmation.confirm(
        this.i18n.t("Groups.ConfirmLeave", { name: this.groupName(g) }),
        "user",
      ))
    )
      return;
    if (
      !decision() ||
      this.activeTab !== tab ||
      this.selected() !== g ||
      !this.canLeave() ||
      this.busy()
    )
      return;
    await this.write(changes.leave, async (operation) => {
      await this.api.request(this.path(g) + "/membership/me", "DELETE");
      if (!operation.current()) return;
      this.callerMembership.set({ member: false, administrator: false });
      this.noteOwn(g["@id"], null);
      this.administrators.set(null);
      // Whoever may see every member list, without running this group, sees themself gone from it.
      this.members.update((members) => members?.filter((m) => !this.isSelf(m)) ?? null);
    }, this.i18n.t("Groups.Left", { name: this.groupName(g) }));
  }
  async addMember() {
    const u = this.userSearch.user(this.newMember);
    if (!u || this.memberIds().has(u["@id"]) || !this.canAdmin) return;
    // A search of the members that would hide the new one ends.
    if (!nameMatches(this.userName(u), this.memberQuery(), this.i18n.language)) this.memberQuery.set("");
    this.memberPicker()?.readyForNext();
    const addedId = u["@id"];
    await this.saveMembers(
      [
        ...(this.members() || []),
        { user: u, administrator: false, member: true },
      ],
      this.i18n.t("Groups.MemberAdded", { name: this.userSearch.label(u) }),
    );
    if (this.memberIds().has(addedId)) this.revealMember(addedId);
  }
  /** Bring the row of a member just added into view without losing the field for the next one. */
  private revealMember(id: string) {
    const host = this.host?.nativeElement;
    if (!host) return;
    afterNextRender(
      () => {
        const index = this.shownRows().findIndex((row) => row.member.user["@id"] === id);
        if (index < 0) return;
        const rows = host.querySelectorAll<HTMLElement>(".groups-member-rows > .groups-member-row");
        showRow(rows[index], host);
      },
      { injector: this.injector },
    );
  }
  private isSelf(m: Member) {
    return m.user["@id"] === this.api.profile["@id"];
  }
  async removeMember(m: Member) {
    const decision = this.coordinator.checkpoint();
    const tab = this.activeTab;
    const group = this.selected();
    if (
      !group ||
      !this.canAdmin ||
      this.onlyAdmin(m) ||
      !this.members()?.includes(m) ||
      this.busy() ||
      !(await this.confirmation.confirm(
        this.i18n.t(this.isSelf(m) ? "Groups.ConfirmRemoveSelf" : "Groups.ConfirmRemoveMember", {
          name: this.memberName(m),
          group: this.groupName(group),
        }),
        "user",
        "delete",
      ))
    )
      return;
    if (
      !decision() ||
      this.activeTab !== tab ||
      this.selected() !== group ||
      !this.members()?.includes(m) ||
      this.onlyAdmin(m)
    )
      return;
    // Focus lost with the member's row goes to the Remove button of the member now in its place, or
    // of the last member when it was last.
    const index = this.shownRows().findIndex((row) => row.member === m);
    await this.saveMembers(
      this.members()!.filter((v) => v !== m),
      this.i18n.t("Groups.MemberRemoved", { name: this.memberName(m) }),
      () => {
        const buttons = this.host?.nativeElement.querySelectorAll<HTMLElement>(
          ".groups-remove-member",
        );
        return buttons?.[Math.max(0, Math.min(index, buttons.length - 1))];
      },
    );
  }
  async toggleAdmin(m: Member) {
    const decision = this.coordinator.checkpoint();
    const tab = this.activeTab;
    const group = this.selected();
    if (
      !group ||
      !this.canAdmin ||
      this.onlyAdmin(m) ||
      !this.members()?.includes(m) ||
      this.busy() ||
      !(await this.confirmation.confirm(
        this.i18n.t(
          !m.administrator
            ? "Groups.ConfirmMakeAdministrator"
            : this.isSelf(m)
              ? "Groups.ConfirmRemoveOwnAdministrator"
              : "Groups.ConfirmRemoveAdministrator",
          { name: this.memberName(m), group: this.groupName(group) },
        ),
        "user",
      ))
    )
      return;
    if (
      !decision() ||
      this.activeTab !== tab ||
      this.selected() !== group ||
      !this.members()?.includes(m) ||
      this.onlyAdmin(m)
    )
      return;
    await this.saveMembers(
      this.members()!.map((v) =>
        v === m ? { ...v, administrator: !v.administrator } : v,
      ),
      this.i18n.t(
        m.administrator
          ? "Groups.AdministratorRemoved"
          : "Groups.AdministratorAdded",
        { name: this.memberName(m) },
      ),
    );
  }
  /** Save the roster `proposed`, and say `spoken` once it is saved. Focus lost goes where `refocus` says. */
  private async saveMembers(
    proposed: Member[],
    spoken: string,
    refocus?: () => HTMLElement | null | undefined,
  ) {
    const g = this.selected();
    if (
      !g ||
      !this.canAdmin ||
      !validMembers(proposed) ||
      !proposed.some((m) => m.administrator)
    )
      return;
    await this.write(
      changes.members,
      async (operation) => {
        const body = {
          users: proposed.map((m) => ({
            user: { "@id": m.user["@id"] },
            administrator: m.administrator,
            member: m.member,
          })),
        };
        const r = await this.api.request<{ users: Member[] }>(
          this.path(g) + "/users",
          "PUT",
          body,
          this.requireEtag(this.memberEtag),
        );
        if (!operation.current()) return;
        if (
          !validMembers(r.data?.users) ||
          !sameMembers(r.data.users, body.users)
        )
          throw new Error(this.i18n.t("Groups.InvalidResponse"));
        this.memberEtag = r.etag;
        this.members.set(r.data.users);
        this.callerMembership.set(this.ownMembership(r.data.users));
        this.noteOwn(g["@id"], this.callerMembership());
        // Someone picked while this was saved is the next to add.
        if (this.memberIds().has(this.newMember)) this.newMember = "";
        if (!this.canAdmin) {
          this.members.set(null);
          this.restricted.set(true);
          this.editName = this.groupName(g);
          this.editDescription = g["schema:description"] ?? "";
          // Someone who only gave up the role is still told who runs the group.
          if (this.callerMembership()?.member)
            this.administrators.set(
              r.data.users.filter((m) => m.administrator).map((m) => m.user),
            );
        } else {
          this.requireEtag(this.memberEtag);
        }
      },
      this.i18n.t("Groups.MembersSaved"),
      true,
      spoken,
      refocus,
    );
  }
}
