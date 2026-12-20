import { groupDirectory, principalPages, userDirectory } from "./principal-pages";
import { RevisionCoordinator } from "./revision-coordinator";
import { uncertainWrite } from "./write-failure";
import { Operation } from "./operation-coordinator";
import { uniquePrincipals } from "./access-validation";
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
  Injector,
  OnInit,
  OnDestroy,
  computed,
  inject,
  signal,
} from "@angular/core";
import { NoticeRepeater } from "./notice-repeater";
import { FormsModule } from "@angular/forms";
import { TranslatePipe } from "@ngx-translate/core";
import { Backend, HttpError } from "./backend.service";
import { NgTemplateOutlet } from "@angular/common";
import { Icon } from "./icon";
import { GroupPicker } from "./group-picker";
import { I18n } from "./i18n";
import { ServerLanguage } from "./server-text";
import { StatusRegion } from "./status-region";
import { returnFocus } from "./focus-return";
import { Router } from "@angular/router";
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
  firstName?: string;
  lastName?: string;
}
export interface Member {
  user: GroupUser;
  administrator: boolean;
  member: boolean;
}
export interface CallerMembership {
  member: boolean;
  administrator: boolean;
}
export const groupName = (g: Group, i18n: Pick<I18n, "t">) =>
  g.specialGroup ? i18n.t("Common.Everyone") : g["schema:name"];
export const userName = (u: GroupUser, i18n: Pick<I18n, "t">) =>
  [u.firstName, u.lastName].filter(Boolean).join(" ") ||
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
  readonly recoveryGroup = signal<Group | null>(null);
  readonly coordinator = new RevisionCoordinator();
  readonly stale = this.coordinator.reloadRequired;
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
  readonly users = signal<GroupUser[]>([]);
  readonly selected = signal<Group | null>(null);
  readonly members = signal<Member[] | null>(null);
  readonly callerMembership = signal<CallerMembership | null>(null);
  readonly restricted = signal(false);
  readonly selecting = signal(false);
  groupEtag: string | null = null;
  memberEtag: string | null = null;
  ngOnDestroy() {
    this.notices.cancel();
    this.announcements.cancel();
    this.coordinator.dispose();
  }
  private readonly _activeTab = signal<"manage" | "create" | "delete">("manage");
  get activeTab(): "manage" | "create" | "delete" {
    return this._activeTab();
  }
  set activeTab(value: "manage" | "create" | "delete") {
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
  private readonly groupOptionList = computed(() => {
    this.i18n.version();
    return this.sortedGroups().map((g) => ({
      id: g["@id"],
      label:
        this.groupName(g) +
        (g["schema:description"]?.trim()
          ? " - " + g["schema:description"]!.trim()
          : ""),
    }));
  });
  private readonly sortedUsers = computed(() => {
    this.i18n.version();
    const collator = new Intl.Collator(this.i18n.locale(undefined));
    return [...this.users()].sort((a, b) =>
      collator.compare(this.userName(a), this.userName(b)),
    );
  });
  private readonly availableUserList = computed(() => {
    const memberIds = new Set((this.members() ?? []).map((m) => m.user["@id"]));
    return this.sortedUsers().filter((u) => !memberIds.has(u["@id"]));
  });
  private readonly memberOptionList = computed(() => {
    this.i18n.version();
    return this.availableUserList().map((u) => ({
      id: u["@id"],
      label: this.userName(u),
    }));
  });
  private readonly adminCount = computed(
    () => (this.members() ?? []).filter((u) => u.administrator).length,
  );
  get groupOptions() {
    return this.groupOptionList();
  }
  get memberOptions() {
    return this.memberOptionList();
  }
  async chooseGroup(id: string) {
    const group = this.groups().find((g) => g["@id"] === id);
    if (group) await this.select(group);
  }
  async selectTab(tab: "manage" | "create" | "delete") {
    if (!this.coordinator.active || this.busy() || this.selecting()) return;
    if (tab !== this.activeTab) this.coordinator.invalidateDecisions();
    if (
      tab === "create" &&
      this.createdGroup &&
      this.selected()?.["@id"] !== this.createdGroup["@id"]
    ) {
      await this.load(this.createdGroup, true);
      return;
    }
    this.activeTab = tab;
    if (
      tab === "manage" &&
      this.selected()?.["@id"] === this.createdGroup?.["@id"]
    ) {
      this.selected.set(null);
      this.members.set(null);
      this.callerMembership.set(null);
      this.groupEtag = this.memberEtag = null;
      this.newMember = "";
    }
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
  readonly userName = (u: GroupUser) => userName(u, this.i18n);
  readonly memberRows = computed(() => {
    this.i18n.version();
    const list = this.members();
    if (!list) return [];
    const admins = this.adminCount();
    return list.map((member) => {
      const name = this.userName(member.user);
      const isOnly = member.administrator && admins === 1;
      return {
        member,
        name,
        isOnlyAdmin: isOnly,
        isAdminAria: this.i18n.t("Groups.IsAdministrator", { name }),
        removeAria: this.i18n.t("Groups.RemoveMember", { name }),
      };
    });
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
  get availableUsers() {
    return this.availableUserList();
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
  onlyAdmin(m: Member) {
    return m.administrator && this.adminCount() === 1;
  }
  async ngOnInit() {
    const operation = this.coordinator.read();
    if (!operation) return;
    this.loading.set(true);
    this.callerMembership.set(null);
    this.ready.set(false);
    this.error.set("");
    try {
      if (!(await this.api.init()) || !operation.current()) return;
      const [groups, users] = await Promise.all([
        principalPages<{ groups: Group[] }>(
          this.api,
          groupDirectory(this.api.config),
          "groups",
          this.i18n.t("Groups.InvalidResponse"),
          operation.signal,
        ),
        principalPages<{ users: GroupUser[] }>(
          this.api,
          userDirectory,
          "users",
          this.i18n.t("Groups.InvalidResponse"),
          operation.signal,
        ),
      ]);
      if (!operation.current()) return;
      if (
        !validGroups(groups.data?.groups) ||
        !uniquePrincipals(users.data?.users)
      )
        throw new Error(this.i18n.t("Groups.InvalidResponse"));
      this.groups.set(groups.data.groups);
      if (
        this.createdGroup &&
        !groups.data.groups.some((g) => g["@id"] === this.createdGroup!["@id"])
      )
        this.createdGroup = null;
      const collator = new Intl.Collator(this.i18n.locale(undefined));
      this.users.set(
        (users.data.users || []).sort((a, b) =>
          collator.compare(this.userName(a), this.userName(b)),
        ),
      );
      this.ready.set(true);
      this.uncertainCreation.set(false);
      this.selected.set(null);
      this.members.set(null);
      this.groupEtag = this.memberEtag = null;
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
  }
  private fail(e: unknown, recoveryGroup: Group | null = null) {
    this.error.set(e instanceof Error ? e.message : String(e));
    this.recoveryGroup.set(recoveryGroup);
    if (e instanceof HttpError && e.status === 412) this.stale.set(true);
  }
  async select(g: Group) {
    if (!this.coordinator.active || this.busy()) return;
    await this.load(g);
  }
  private async load(g: Group, returningToCreate = false, parent?: Operation) {
    const operation = parent ?? this.coordinator.read();
    if (!operation) return;
    this.callerMembership.set(null);
    const previous = this.selected();
    const recovering =
      previous?.["@id"] === g["@id"] &&
      (this.stale() || this.recoveryGroup()?.["@id"] === g["@id"]);
    // Preserve only edited fields; untouched fields adopt the recovered server baseline.
    const draftName =
      recovering && this.editName !== this.groupName(previous!)
        ? this.editName
        : undefined;
    const draftDescription =
      recovering &&
      this.editDescription !== (previous!["schema:description"] || "")
        ? this.editDescription
        : undefined;
    // Keep the current panel intact until both reads complete when changing tabs.
    if (returningToCreate) this.busy.set(true);
    else {
      if (!recovering) {
        this.selected.set(null);
        this.members.set(null);
        this.stale.set(false);
        this.restricted.set(false);
        this.groupEtag = this.memberEtag = null;
      }
      this.selecting.set(true);
    }
    this.error.set("");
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
      let restricted = !!detail.data.specialGroup;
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
          else {
            if (returningToCreate) throw e;
            this.fail(e, g);
          }
        }
      }
      // An authorized roster already establishes our relationship. Otherwise ask only about self.
      const membership = members
        ? this.ownMembership(members)
        : await this.readCallerMembership(g, operation.signal);
      if (!operation.current()) return;
      this.callerMembership.set(membership);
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
      if (returningToCreate) this.activeTab = "create";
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
          if (this.createdGroup?.["@id"] === g["@id"]) {
            this.createdGroup = null;
            if (returningToCreate) this.activeTab = "create";
          }
          if (this.selected()?.["@id"] === g["@id"]) {
            this.selected.set(null);
            this.members.set(null);
          }
          this.fail(e);
        } else this.fail(e, g);
      }
    } finally {
      if (operation.current()) {
        if (returningToCreate) this.busy.set(false);
        else this.selecting.set(false);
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
   * Run the write `action`, then show `message` and say `spoken`. A write disables the page's
   * controls, which takes focus from the one that had it, and can remove that control. Focus goes
   * back to it, and otherwise where `refocus` says, before the first control of the form it was in
   * or of the open tab.
   */
  private async write(
    action: (operation: Operation) => Promise<void>,
    message: string,
    needsRevision = true,
    spoken = message,
    refocus?: () => HTMLElement | null | undefined,
  ) {
    if (this.busy() || this.selecting() || (needsRevision && this.stale()))
      return;
    const previousReload = this.stale();
    const operation = this.coordinator.write(!needsRevision);
    if (!operation) return;
    const focused = document.activeElement;
    this.busy.set(true);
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
      this.fail(e, needsReload ? this.selected() : null);
    } finally {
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
    await this.write(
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
        await this.load(r.data, false, operation);
      },
      this.i18n.t("Groups.Created"),
      false,
    );
  }
  async save() {
    const g = this.selected();
    if (!g || !this.canAdmin || !this.editName.trim()) return;
    const body = {
      "schema:name": this.editName.trim(),
      "schema:description": this.editDescription.trim(),
    };
    await this.write(async (operation) => {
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
    await this.write(async (operation) => {
      await this.api.request(
        this.path(g),
        "DELETE",
        undefined,
        this.requireEtag(this.groupEtag),
      );
      if (!operation.current()) return;
      this.groups.update((gs) => gs.filter((v) => v["@id"] !== g["@id"]));
      this.selected.set(null);
      this.members.set(null);
      this.callerMembership.set(null);
      this.groupEtag = this.memberEtag = null;
      if (this.createdGroup?.["@id"] === g["@id"]) this.createdGroup = null;
    }, this.i18n.t("Groups.Deleted"));
  }
  async addMember() {
    const u = this.availableUsers.find((u) => u["@id"] === this.newMember);
    if (!u || !this.canAdmin) return;
    await this.saveMembers(
      [
        ...(this.members() || []),
        { user: u, administrator: false, member: true },
      ],
      this.i18n.t("Groups.MemberAdded", { name: this.userName(u) }),
    );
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
        this.i18n.t("Groups.ConfirmRemoveMember", {
          name: this.userName(m.user),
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
    const index = this.members()!.indexOf(m);
    await this.saveMembers(
      this.members()!.filter((v) => v !== m),
      this.i18n.t("Groups.MemberRemoved", { name: this.userName(m.user) }),
      () => {
        const buttons = this.host?.nativeElement.querySelectorAll<HTMLElement>(
          ".groups-remove-member",
        );
        return buttons?.[Math.min(index, buttons.length - 1)];
      },
    );
  }
  async toggleAdmin(m: Member) {
    const decision = this.coordinator.checkpoint();
    const tab = this.activeTab;
    const group = this.selected();
    if (
      !this.canAdmin ||
      this.onlyAdmin(m) ||
      !this.members()?.includes(m) ||
      this.busy() ||
      !(await this.confirmation.confirm(
        this.i18n.t(
          m.administrator
            ? "Groups.ConfirmRemoveAdministrator"
            : "Groups.ConfirmMakeAdministrator",
          { name: this.userName(m.user) },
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
        { name: this.userName(m.user) },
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
        this.newMember = "";
        if (!this.canAdmin) {
          this.members.set(null);
          this.restricted.set(true);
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
