import { defined } from "../testing/defined";
import { deferredCall } from "../testing/deferred";
import { Confirmation } from "./confirmation";
import { TestBed } from "@angular/core/testing";
import { beforeEach, afterEach, describe, it, expect, vi } from "vitest";
import { I18n } from "./i18n";
import { Groups, Group, Member } from "./groups";
import { Backend, HttpError } from "./backend.service";
const g: Group = { "@id": "group/id", "schema:name": "Team" };
const me: Member = {
  user: { "@id": "me", firstName: "Me" },
  administrator: true,
  member: true,
};
const other: Member = {
  user: { "@id": "other", firstName: "Other" },
  administrator: false,
  member: true,
};
describe("Groups", () => {
  let host: Groups;
  let request: ReturnType<typeof vi.fn>;
  beforeEach(() => {
    request = vi.fn();
    TestBed.configureTestingModule({
      providers: [
        {
          provide: Backend,
          useValue: {
            request,
            profile: { "@id": "me" },
            config: { groupRestAPI: "https://group.example", resourceRestAPI: "https://resource.example" },
            init: async () => true,
          },
        },
      ],
    });
    host = TestBed.runInInjectionContext(() => new Groups());
    host.selected.set(g);
    host.members.set([me]);
    host.groups.set([g]);
    host.groupEtag = '"group1"';
    host.memberEtag = '"members1"';
    host.editName = "Team";
    vi.spyOn(TestBed.inject(Confirmation), "confirm").mockResolvedValue(true);
  });
  afterEach(() => vi.restoreAllMocks());
  /** What the member picker offers for `text` when the server's matches are `users`. */
  const search = async (text: string, ...users: unknown[]) => {
    request.mockResolvedValueOnce({ data: { users } });
    const options = await host.findUsers()(text, new AbortController().signal);
    request.mockClear();
    return options;
  };
  /** Have the member picker find `other`, so that it can be chosen. */
  const offer = () => search("Other", other.user);
  it.each(["unchanged", "wrong-role", "extra-user"])(
    "requires membership acknowledgement for a %s response",
    async (outcome) => {
      await offer();
      host.newMember = "other";
      const before = host.members();
      request.mockResolvedValue({
        data: {
          users:
            outcome === "unchanged"
              ? [me]
              : [
                  me,
                  { ...other, administrator: outcome === "wrong-role" },
                  ...(outcome === "extra-user"
                    ? [{ ...other, user: { "@id": "unexpected" } }]
                    : []),
                ],
        },
        etag: '"unconfirmed"',
      });
      await host.addMember();
      expect(host.stale()).toBe(true);
      expect(host.members()).toBe(before);
      expect(host.memberEtag).toBe('"members1"');
      expect(host.newMember).toBe("other");
      expect(host.notice()).toBe("");
      await host.addMember();
      expect(request).toHaveBeenCalledTimes(1);
    },
  );
  it("accepts reordered membership acknowledgements with updated extracts", async () => {
    await offer();
    host.newMember = "other";
    request.mockResolvedValue({
      data: {
        users: [
          { ...other, user: { ...other.user, firstName: "Updated" } },
          me,
        ],
      },
      etag: '"members2"',
    });
    await host.addMember();
    expect(host.stale()).toBe(false);
    expect(host.memberEtag).toBe('"members2"');
    expect(host.notice()).not.toBe("");
  });
  it("writes narrowed details with the group revision and advances it", async () => {
    host.editName = " Renamed ";
    host.editDescription = " Description ";
    request.mockResolvedValue({
      data: { ...g, "schema:name": "Renamed" },
      etag: '"group2"',
    });
    await host.save();
    expect(request).toHaveBeenCalledWith(
      "https://group.example/groups/group%2Fid",
      "PUT",
      { "schema:name": "Renamed", "schema:description": "Description" },
      '"group1"',
    );
    expect(host.groupEtag).toBe('"group2"');
    expect(host.memberEtag).toBe('"members1"');
    expect(host.selected()?.["schema:name"]).toBe("Renamed");
  });
  it("keeps group edits after a conflict without changing the saved listing", async () => {
    host.editName = "Local edit";
    request.mockRejectedValue(new HttpError(412, "changed"));
    await host.save();
    expect(host.editName).toBe("Local edit");
    expect(defined(host.groups()[0], "first group")["schema:name"]).toBe("Team");
    expect(host.error()).toBe("changed");
    expect(host.recoveryGroup()).toEqual(g);
  });
  it("does not offer an older selected group as recovery for a duplicate creation name", async () => {
    await host.selectTab("create");
    host.newName = "Existing name";
    request.mockRejectedValue(new HttpError(409, "Group names must be unique"));
    await host.create();
    expect(host.error()).toBe("Group names must be unique");
    expect(host.newName).toBe("Existing name");
    expect(host.selected()).toEqual(g);
    expect(host.recoveryGroup()).toBeNull();
    expect(host.uncertainCreation()).toBe(false);
  });
  it("offers the failed read's group for recovery even before it can be selected", async () => {
    const another = { ...g, "@id": "another" };
    request.mockRejectedValue(new HttpError(503, "Temporarily unavailable"));
    await host.select(another);
    expect(host.selected()).toBeNull();
    expect(host.recoveryGroup()).toEqual(another);
  });
  it("sends identifiers only and the membership revision", async () => {
    await offer();
    host.newMember = "other";
    request.mockResolvedValue({
      data: { users: [me, other] },
      etag: '"members2"',
    });
    await host.addMember();
    expect(request).toHaveBeenCalledWith(
      "https://group.example/groups/group%2Fid/users",
      "PUT",
      {
        users: [
          { user: { "@id": "me" }, administrator: true, member: true },
          { user: { "@id": "other" }, administrator: false, member: true },
        ],
      },
      '"members1"',
    );
    expect(host.memberEtag).toBe('"members2"');
    expect(host.groupEtag).toBe('"group1"');
  });
  it("keeps the persisted membership on failure and retains the requested new member", async () => {
    await offer();
    host.newMember = "other";
    request.mockRejectedValue(new HttpError(412, "changed"));
    await host.addMember();
    expect(host.members()).toEqual([me]);
    expect(host.newMember).toBe("other");
  });
  it("protects the last administrator from removal and demotion", async () => {
    await host.removeMember(me);
    await host.toggleAdmin(me);
    expect(request).not.toHaveBeenCalled();
    expect(TestBed.inject(Confirmation).confirm).not.toHaveBeenCalled();
  });
  it("honors cancelled administrator, removal and deletion confirmations", async () => {
    host.members.set([me, other]);
    vi.mocked(TestBed.inject(Confirmation).confirm).mockResolvedValue(false);
    await host.toggleAdmin(other);
    await host.removeMember(other);
    await host.remove();
    expect(request).not.toHaveBeenCalled();
    expect(host.members()).toEqual([me, other]);
    expect(host.notice()).toBe("");
    expect(host.announcement()).toBe("");
  });
  it("never gives special groups or ordinary members admin controls", async () => {
    host.selected.set({ ...g, specialGroup: true });
    await host.remove();
    await host.save();
    expect(host.canAdmin).toBe(false);
    host.selected.set(g);
    host.members.set([{ ...me, administrator: false }]);
    await host.save();
    await host.toggleAdmin(other);
    expect(request).not.toHaveBeenCalled();
  });
  it("treats a forbidden roster as restricted, not empty", async () => {
    request
      .mockResolvedValueOnce({ data: g, etag: '"g"' })
      .mockRejectedValueOnce(new HttpError(403, "forbidden"));
    await host.select(g);
    expect(host.restricted()).toBe(true);
    expect(host.members()).toBeNull();
    expect(host.error()).toBe("");
    expect(host.canAdmin).toBe(false);
  });
  it("ignores a late selection response", async () => {
    const selection = deferredCall<unknown>("group request");
    request
      .mockImplementationOnce(selection.answer)
      .mockResolvedValueOnce({ data: { ...g, "@id": "new" }, etag: '"new"' })
      .mockResolvedValueOnce({ data: { users: [me] }, etag: '"newMembers"' });
    const first = host.select(g);
    await host.select({ ...g, "@id": "new" });
    selection.resolve({ data: g, etag: '"old"' });
    await first;
    expect(host.selected()?.["@id"]).toBe("new");
    expect(host.groupEtag).toBe('"new"');
  });
  it("serializes writes and blocks selection during a pending mutation", async () => {
    request.mockReturnValue(new Promise(() => {}));
    void host.save();
    await host.remove();
    await host.select({ ...g, "@id": "new" });
    await host.save();
    expect(request).toHaveBeenCalledTimes(1);
    expect(host.selected()?.["@id"]).toBe(g["@id"]);
  });
  it("sorts groups in the page's language", () => {
    vi.spyOn(TestBed.inject(I18n), "locale").mockReturnValue("hu-HU");
    host.groups.set(["Csaba", "Czakó", "Ádám"].map((name) => ({ ...g, "@id": name, "schema:name": name })));
    // Hungarian treats "cs" as a letter of its own, after "c".
    expect(host["sortedGroups"]().map((group) => group["schema:name"])).toEqual(["Ádám", "Czakó", "Csaba"]);
  });
  it("forgets a deleted group's revisions with its selection", async () => {
    host.members.set([me, other]);
    request.mockResolvedValue({ data: {} });
    await host.remove();
    expect(host.selected()).toBeNull();
    expect([host.groupEtag, host.memberEtag]).toEqual([null, null]);
  });
  it("rejects a group details reply that does not acknowledge the submitted name or description", async () => {
    host.editName = "Renamed";
    host.editDescription = "New description";
    request.mockResolvedValue({
      data: { ...g, "schema:name": "Team", "schema:description": "Old" },
      etag: '"group2"',
    });
    await host.save();
    expect(host.error()).toContain("incomplete or ambiguous");
    expect(host.selected()?.["schema:name"]).toBe("Team");
  });
  it("refuses writes without a read-time revision", async () => {
    host.groupEtag = null;
    await host.save();
    expect(request).not.toHaveBeenCalled();
    expect(host.error()).toContain("revision");
  });
  it("clears privileged membership after demoting yourself even when no revision returns", async () => {
    host.members.set([me, { ...other, administrator: true }]);
    request.mockResolvedValue({
      data: {
        users: [
          { ...me, administrator: false },
          { ...other, administrator: true },
        ],
      },
      etag: null,
    });
    await host.toggleAdmin(me);
    expect(host.canAdmin).toBe(false);
    expect(host.members()).toBeNull();
    expect(host.restricted()).toBe(true);
    expect(host.error()).toBe("");
    expect(host.notice()).not.toBe("");
  });
  it("creates a group, loads its independent revisions and clears the creation input", async () => {
    host.newName = " New ";
    const created = { ...g, "@id": "created", "schema:name": "New" };
    request
      .mockResolvedValueOnce({ data: created, etag: '"1"' })
      .mockResolvedValueOnce({ data: created, etag: '"1"' })
      .mockResolvedValueOnce({ data: { users: [me] }, etag: '"m1"' });
    await host.create();
    expect(request.mock.calls[0]).toEqual([
      "https://group.example/groups",
      "POST",
      { "schema:name": "New", "schema:description": "" },
    ]);
    expect(host.newName).toBe("");
    expect(host.selected()).toEqual(created);
    expect(host.canAdmin).toBe(true);
  });
  it("deletes only after confirmation using the group revision", async () => {
    request.mockResolvedValue({ data: undefined });
    await host.remove();
    expect(request).toHaveBeenCalledWith(
      "https://group.example/groups/group%2Fid",
      "DELETE",
      undefined,
      '"group1"',
    );
    expect(host.selected()).toBeNull();
    expect(host.groups()).toEqual([]);
  });
  it("starts in Manage, reads no users, and calls the built-in group Everyone", async () => {
    request.mockResolvedValueOnce({
      data: { groups: [{ ...g, specialGroup: true }] },
    });
    await host.ngOnInit();
    expect(host.activeTab).toBe("manage");
    expect(request.mock.calls.map(([path]: unknown[]) => path)).toEqual([
      "https://group.example/groups?limit=500",
      "https://group.example/groups/membership/me",
    ]);
    expect(defined(host.groupOptions[0], "first group option").label).toBe("Everyone");
  });
  it("adds descriptions to group choices only when they contain text", () => {
    host.groups.set([{ ...g, "schema:description": " Genomics team " }]);
    expect(defined(host.groupOptions[0], "first group option").label).toBe("Team - Genomics team");
    host.groups.set([{ ...g, "schema:description": "  " }]);
    expect(defined(host.groupOptions[0], "first group option").label).toBe("Team");
  });
  it("does not expose email addresses as member names, and falls back to schema:name", () => {
    // A user record from the server can carry an email address that a member's type does not name.
    const user = { "@id": "id", email: "private@example.org" };
    expect(host.userName(user)).toBe("Unnamed user");
    expect(host.userName({ "@id": "id2", "schema:name": "  Ada Lovelace  " })).toBe("Ada Lovelace");
  });
  it("serializes creation, retains failed input, and requires reading back an uncertain outcome", async () => {
    const creation = deferredCall<unknown>("creation request");
    host.newName = "Researchers";
    request.mockImplementationOnce(creation.answer);
    const pending = host.create();
    await host.create();
    expect(request).toHaveBeenCalledTimes(1);
    creation.reject(new Error("Unavailable"));
    await pending;
    expect(host.newName).toBe("Researchers");
    await host.create();
    expect(request).toHaveBeenCalledTimes(1);
    expect(host.uncertainCreation()).toBe(true);
    request.mockResolvedValueOnce({ data: { groups: [g] } });
    await host.ngOnInit();
    expect(host.uncertainCreation()).toBe(false);
    expect(host.newName).toBe("Researchers");
  });
  it("keeps a group just created open in every tab, and shows its editor in Create", async () => {
    await host.selectTab("create");
    host.newName = "New";
    const created = { ...g, "@id": "created", "schema:name": "New" };
    request
      .mockResolvedValueOnce({ data: created })
      .mockResolvedValueOnce({ data: created, etag: '"g"' })
      .mockResolvedValueOnce({ data: { users: [me] }, etag: '"m"' });
    await host.create();
    expect(host.activeTab).toBe("create");
    expect(host.createdGroup).toEqual(created);
    expect(host.newName).toBe("");
    request.mockClear();
    for (const tab of ["manage", "delete", "create"] as const) {
      await host.selectTab(tab);
      expect(host.selected()).toEqual(created);
      expect([host.groupEtag, host.memberEtag]).toEqual(['"g"', '"m"']);
    }
    expect(request).not.toHaveBeenCalled();
  });
  it("keeps the group open in Manage when the person returns to Create", async () => {
    host.createdGroup = { ...g, "@id": "created", "schema:name": "New" };
    host.editName = "Draft";
    await host.selectTab("create");
    expect(host.activeTab).toBe("create");
    expect(host.selected()).toBe(g);
    expect(host.editName).toBe("Draft");
    expect(request).not.toHaveBeenCalled();
  });
  it("reports roster failures other than forbidden and does not call them an empty roster", async () => {
    request
      .mockResolvedValueOnce({ data: g, etag: '"g"' })
      .mockRejectedValueOnce(new HttpError(500, "Roster unavailable"));
    await host.select(g);
    expect(host.error()).toBe("Roster unavailable");
    expect(host.restricted()).toBe(false);
    expect(host.members()).toBeNull();
  });
  it("recognizes administration only for the signed-in CEDAR identifier", () => {
    host.members.set([{ ...me, user: { ...me.user, "@id": "someone-else" } }]);
    expect(host.canAdmin).toBe(false);
    host.members.set([me]);
    expect(host.canAdmin).toBe(true);
  });
  it("keeps administrator state unchanged when confirmation or the save fails", async () => {
    host.members.set([me, other]);
    vi.mocked(TestBed.inject(Confirmation).confirm).mockResolvedValueOnce(
      false,
    );
    await host.toggleAdmin(other);
    expect(host.members()).toEqual([me, other]);
    request.mockRejectedValueOnce(new Error("Unavailable"));
    await host.toggleAdmin(other);
    expect(host.members()).toEqual([me, other]);
  });
  it("confirms administrator removal and announces the successful membership update", async () => {
    const admin = { ...other, administrator: true };
    host.members.set([me, admin]);
    request.mockResolvedValue({ data: { users: [me, other] }, etag: '"m2"' });
    await host.toggleAdmin(admin);
    expect(TestBed.inject(Confirmation).confirm).toHaveBeenCalledWith(
      "Remove administrator access for Other?",
      "user",
    );
    expect(host.members()).toEqual([me, other]);
    expect(host.notice()).toBe("Group members saved.");
  });
  it("does not delete another selection if it changes during confirmation", async () => {
    const next = { ...g, "@id": "next" };
    vi.mocked(TestBed.inject(Confirmation).confirm).mockImplementation(
      async () => {
        host.selected.set(next);
        return true;
      },
    );
    await host.remove();
    expect(request).not.toHaveBeenCalled();
    expect(host.selected()).toEqual(next);
  });
  it("removes a separately loaded group by identifier and announces deletion", async () => {
    const keep = { ...g, "@id": "keep" };
    host.groups.set([g, keep]);
    host.selected.set({ ...g });
    host.createdGroup = g;
    request.mockResolvedValue({ data: undefined });
    await host.remove();
    expect(host.groups()).toEqual([keep]);
    expect(host.createdGroup).toBeNull();
    expect(host.notice()).toBe("Group deleted.");
  });
  it("keeps the autocomplete entry and selected editor when deletion fails", async () => {
    request.mockRejectedValue(new HttpError(412, "Changed"));
    await host.remove();
    expect(host.groups()).toEqual([g]);
    expect(host.selected()).toEqual(g);
    expect(host.error()).toBe("Changed");
  });
  it("offers only nonmembers and refuses duplicate member additions", async () => {
    // A page of people who are all members already does not end the search.
    request.mockResolvedValueOnce({ data: { users: [me.user], paging: { next: "/users?q=e&offset=1" } } });
    expect(await search("e", other.user)).toEqual([{ id: "other", name: "Other", label: "Other" }]);
    host.members.set([me, other]);
    host.newMember = "other";
    await host.addMember();
    expect(request).not.toHaveBeenCalled();
  });
  it("asks before the group is left with a user chosen and not added, and only then", async () => {
    const confirm = vi.mocked(TestBed.inject(Confirmation).confirm);
    const warned = () => {
      const event = new Event("beforeunload", { cancelable: true });
      host.beforeUnload(event as BeforeUnloadEvent);
      return event.defaultPrevented;
    };
    expect([await host.mayLeave(null), warned()]).toEqual([true, false]);
    await offer();
    host.newMember = "other";
    expect(warned()).toBe(true);
    confirm.mockResolvedValueOnce(false);
    expect(await host.mayLeave("another group")).toBe(false);
    expect(confirm.mock.calls).toEqual([["Leave without adding Other to “Team”?"]]);
    expect(await host.mayLeave(null)).toBe(true);
    confirm.mockClear();
    host.members.set([me, other]);
    expect([await host.mayLeave(null), warned()]).toEqual([true, false]);
    expect(confirm).not.toHaveBeenCalled();
  });
  it("finds a member by names typed in another order", () => {
    host.members.set([me, { ...other, user: { "@id": "other", firstName: "Ada", lastName: "Lovelace" } }]);
    host.memberQuery.set("lovelace ada");
    expect(host.shownRows().map((row) => row.name)).toEqual(["Ada Lovelace"]);
  });
  it("removes a member once confirmed, updates the roster, and restores that user to the picker", async () => {
    host.members.set([me, other]);
    expect(await search("Other", other.user)).toEqual([]);
    request.mockResolvedValue({ data: { users: [me] }, etag: '"m2"' });
    await host.removeMember(other);
    expect(TestBed.inject(Confirmation).confirm).toHaveBeenCalledWith(
      "Remove Other from group “Team”?",
      "user",
      "delete",
    );
    expect(host.members()).toEqual([me]);
    expect(host.notice()).toBe("Group members saved.");
    expect(await search("Other", other.user)).toEqual([{ id: "other", name: "Other", label: "Other" }]);
  });
  it("asks nothing and writes nothing when a member is removed during another write", async () => {
    host.members.set([me, other]);
    host.busy.set(true);
    await host.removeMember(other);
    expect(TestBed.inject(Confirmation).confirm).not.toHaveBeenCalled();
    expect(request).not.toHaveBeenCalled();
  });
  it("serializes membership edits and prevents a tab or selection change while saving", async () => {
    await offer();
    host.members.set([me, other]);
    const removal = deferredCall<unknown>("removal request");
    request.mockImplementationOnce(removal.answer);
    const pending = host.removeMember(other);
    await host.toggleAdmin(other);
    await host.selectTab("create");
    expect(host.activeTab).toBe("manage");
    expect(request).toHaveBeenCalledTimes(1);
    removal.resolve({ data: { users: [me] }, etag: '"m2"' });
    await pending;
    host.newMember = "other";
    request.mockResolvedValue({ data: { users: [me, other] }, etag: '"m3"' });
    await host.addMember();
    expect(request).toHaveBeenCalledTimes(2);
  });
  it("blocks stale membership writes until the explicit recovery read completes", async () => {
    host.members.set([me, other]);
    request.mockRejectedValueOnce(new HttpError(412, "Changed"));
    await host.removeMember(other);
    await host.toggleAdmin(other);
    expect(request).toHaveBeenCalledTimes(1);
    const selection = deferredCall<unknown>("group request");
    request
      .mockImplementationOnce(selection.answer)
      .mockResolvedValueOnce({
        data: { users: [me, other] },
        etag: '"new-members"',
      });
    const reload = host.select(g);
    await host.toggleAdmin(other);
    expect(request).toHaveBeenCalledTimes(2);
    selection.resolve({ data: g, etag: '"new-group"' });
    await reload;
    request.mockResolvedValueOnce({
      data: { users: [me] },
      etag: '"next-members"',
    });
    await host.removeMember(other);
    expect(request.mock.calls.at(-1)?.[3]).toBe('"new-members"');
  });
  it("advances the membership revision on every save without changing the group revision", async () => {
    await offer();
    for (let revision = 2; revision <= 5; revision++) {
      if (revision % 2 === 0) {
        host.newMember = "other";
        request.mockResolvedValueOnce({
          data: { users: [me, other] },
          etag: '"members' + revision + '"',
        });
        await host.addMember();
      } else {
        request.mockResolvedValueOnce({
          data: { users: [me] },
          etag: '"members' + revision + '"',
        });
        await host.removeMember(other);
      }
      expect(request.mock.calls.at(-1)?.[3]).toBe(
        '"members' + (revision - 1) + '"',
      );
      expect(host.memberEtag).toBe('"members' + revision + '"');
      expect(host.groupEtag).toBe('"group1"');
    }
  });
  for (const status of [400, 401, 403, 404, 409, 412, 422, 428, 500, 503]) {
    for (const action of ["details", "members", "delete"]) {
      it(`${action}: HTTP ${status} retains the draft and coordinates recovery`, async () => {
        host.editName = "Local draft";
        await offer();
        host.newMember = "other";
        const run = () =>
          action === "details"
            ? host.save()
            : action === "members"
              ? host.addMember()
              : host.remove();
        request.mockRejectedValue(new HttpError(status, "Rejected"));
        await run();
        expect(host.selected()).toBe(g);
        expect(host.members()).toEqual([me]);
        expect(host.editName).toBe("Local draft");
        expect(host.newMember).toBe("other");
        expect(host.stale()).toBe(![400, 422].includes(status));
        await run();
        expect(request).toHaveBeenCalledTimes(
          [400, 422].includes(status) ? 2 : 1,
        );
        request
          .mockResolvedValueOnce({ data: g, etag: '"fresh-group"' })
          .mockResolvedValueOnce({
            data: { users: [me] },
            etag: '"fresh-members"',
          });
        await host.select(g);
        expect(host.error()).toBe("");
        expect(host.stale()).toBe(false);
        expect(host.groupEtag).toBe('"fresh-group"');
        expect(host.memberEtag).toBe('"fresh-members"');
      });
    }
  }
  for (const boundary of ["detail", "roster", "directory"]) {
    for (const invalid of [
      null,
      {},
      [null],
      [{ "@id": "duplicate" }, { "@id": "duplicate" }],
    ]) {
      it(`rejects malformed ${boundary}: ${JSON.stringify(invalid)} and recovers`, async () => {
        if (boundary === "directory") {
          request.mockResolvedValueOnce({ data: { groups: invalid } });
          await host.ngOnInit();
          expect(host.ready()).toBe(false);
          request.mockResolvedValueOnce({ data: { groups: [g] } });
          await host.ngOnInit();
          expect(host.ready()).toBe(true);
        } else {
          request.mockResolvedValueOnce({
            data: boundary === "detail" ? invalid : g,
            etag: '"g"',
          });
          if (boundary === "roster")
            request.mockResolvedValueOnce({
              data: { users: invalid },
              etag: '"m"',
            });
          host.selected.set(null);
          host.members.set(null);
          await host.select(g);
          expect(host.canAdmin).toBe(false);
          expect(host.error()).toContain("incomplete");
          request
            .mockResolvedValueOnce({ data: g, etag: '"g"' })
            .mockResolvedValueOnce({ data: { users: [me] }, etag: '"m"' });
          await host.select(g);
          expect(host.canAdmin).toBe(true);
        }
        expect(host.error()).toBe("");
      });
    }
  }
  for (const action of ["details", "members", "create", "delete"]) {
    for (const outcome of ["success", "failure"]) {
      it(`ignores ${action} ${outcome} after destruction`, async () => {
        host.newName = "New";
        await offer();
        host.newMember = "other";
        const write = deferredCall<unknown>("write request");
        request.mockImplementationOnce(write.answer);
        const pending =
          action === "details"
            ? host.save()
            : action === "members"
              ? host.addMember()
              : action === "create"
                ? host.create()
                : host.remove();
        await vi.waitFor(() => expect(write.called()).toBe(true));
        host.ngOnDestroy();
        const state = [
          host.selected(),
          host.members(),
          host.groups(),
          host.notice(),
          host.error(),
        ];
        if (outcome === "success")
          write.resolve({
            data:
              action === "members"
                ? { users: [me, other] }
                : { ...g, "schema:name": "New" },
            etag: '"next"',
          });
        else write.reject(new Error("Late failure"));
        await pending;
        expect([
          host.selected(),
          host.members(),
          host.groups(),
          host.notice(),
          host.error(),
        ]).toEqual(state);
        expect(request).toHaveBeenCalledTimes(1);
      });
    }
  }
  for (const action of ["delete", "administrator", "removal"]) {
    for (const transition of ["destroy", "reload", "failed-write", "tab"]) {
      it(`${action} confirmation expires after ${transition}`, async () => {
        host.members.set([me, other]);
        const decision = deferredCall<boolean>("confirmation");
        vi.mocked(TestBed.inject(Confirmation).confirm).mockImplementationOnce(decision.answer);
        const pending =
          action === "delete"
            ? host.remove()
            : action === "removal"
              ? host.removeMember(other)
              : host.toggleAdmin(other);
        if (transition === "destroy") host.ngOnDestroy();
        if (transition === "tab") await host.selectTab("create");
        if (transition === "reload") {
          request
            .mockResolvedValueOnce({ data: g, etag: '"g"' })
            .mockResolvedValueOnce({
              data: { users: [me, other] },
              etag: '"m"',
            });
          await host.select(g);
        }
        if (transition === "failed-write") {
          request.mockRejectedValueOnce(new HttpError(400, "Rejected"));
          await host.save();
        }
        request.mockClear();
        decision.resolve(true);
        await pending;
        expect(request).not.toHaveBeenCalled();
      });
    }
  }
  for (const missing of ["group", "members", "both"]) {
    it(`missing ${missing} revision disables mutations immediately and can reload`, async () => {
      request
        .mockResolvedValueOnce({
          data: g,
          etag: missing === "members" ? '"g"' : null,
        })
        .mockResolvedValueOnce({
          data: { users: [me] },
          etag: missing === "group" ? '"m"' : null,
        });
      await host.select(g);
      expect(host.stale()).toBe(true);
      expect(host.error()).toContain("revision");
      request.mockClear();
      await host.save();
      await host.remove();
      expect(request).not.toHaveBeenCalled();
    });
  }
  for (const action of ["details", "members", "create"]) {
    for (const payload of [
      null,
      {},
      { "@id": "wrong", "schema:name": "Wrong" },
      { users: [{ ...me, administrator: "true" }] },
    ]) {
      it(`${action} refuses an invalid acknowledgement ${JSON.stringify(payload)}`, async () => {
        host.newName = "New";
        await offer();
        host.newMember = "other";
        request.mockResolvedValue({ data: payload, etag: '"next"' });
        if (action === "details") await host.save();
        else if (action === "members") await host.addMember();
        else await host.create();
        // A new identifier is a valid create acknowledgement; it must still load a valid roster.
        if (action === "create" && payload && "@id" in payload) {
          expect(host.error()).toContain("incomplete");
          return;
        }
        expect(host.selected()).toBe(g);
        expect(host.members()).toEqual([me]);
        expect(host.notice()).toBe("");
        expect(
          action === "create" ? host.uncertainCreation() : host.stale(),
        ).toBe(true);
      });
    }
  }
  it("accepts empty directories and rosters as empty, never as malformed data", async () => {
    request.mockResolvedValueOnce({ data: { groups: [] } });
    await host.ngOnInit();
    expect(host.ready()).toBe(true);
    expect(host.groups()).toEqual([]);
    request
      .mockResolvedValueOnce({ data: g, etag: '"g"' })
      .mockResolvedValueOnce({ data: { users: [] }, etag: '"m"' });
    await host.select(g);
    expect(host.members()).toEqual([]);
    expect(host.canAdmin).toBe(false);
    expect(host.error()).toBe("");
  });
  for (const recovery of ["read", "directory"]) {
    it(`an externally deleted created group cannot trap the Create tab after ${recovery} recovery`, async () => {
      host.createdGroup = { ...g, "@id": "deleted", "schema:name": "Deleted" };
      if (recovery === "read") {
        request.mockRejectedValueOnce(new HttpError(404, "Group deleted"));
        await host.select(host.createdGroup);
        expect(host.recoveryGroup()).toBeNull();
        expect(host.selected()).toBeNull();
      } else {
        request.mockResolvedValueOnce({ data: { groups: [g] } });
        await host.ngOnInit();
      }
      await host.selectTab("create");
      expect(host.activeTab).toBe("create");
      expect(host.createdGroup).toBeNull();
      const created = {
        ...g,
        "@id": "replacement",
        "schema:name": "Replacement",
      };
      host.newName = "Replacement";
      request
        .mockResolvedValueOnce({ data: created })
        .mockResolvedValueOnce({ data: created, etag: '"g"' })
        .mockResolvedValueOnce({ data: { users: [me] }, etag: '"m"' });
      await host.create();
      expect(host.createdGroup).toEqual(created);
      expect(host.selected()).toEqual(created);
      expect(host.error()).toBe("");
    });
  }
  it("checks self-membership without requesting /users for known non-admin groups", async () => {
    const otherGroup = { ...g, "@id": "https://group.example/groups/other", "schema:name": "Other" };
    request
      .mockResolvedValueOnce({ data: { groups: [g, otherGroup] } })
      .mockResolvedValueOnce({ data: { groups: [{ "@id": g["@id"], member: true, administrator: false }] } });
    await host.ngOnInit();
    request.mockClear();

    // Non-member group: never fires GET /groups/.../users (no 403).
    request
      .mockResolvedValueOnce({ data: otherGroup, etag: '"g1"' })
      .mockResolvedValueOnce({ data: { member: false, administrator: false } });
    await host.select(otherGroup);
    expect(request.mock.calls.some(([url]) => String(url).endsWith("/users"))).toBe(false);
    expect(host.restricted()).toBe(true);
    expect(host.canAdmin).toBe(false);
    expect(host.error()).toBe("");

    request.mockClear();
    // Non-admin member group: checks membership and administrators, never /users.
    request
      .mockResolvedValueOnce({ data: g, etag: '"g2"' })
      .mockResolvedValueOnce({ data: { member: true, administrator: false } })
      .mockResolvedValueOnce({ data: { administrators: [{ firstName: "Admin", lastName: "One" }] } });
    await host.select(g);
    expect(request.mock.calls.some(([url]) => String(url).endsWith("/users"))).toBe(false);
    expect(host.restricted()).toBe(true);
    expect(host.canAdmin).toBe(false);
    expect(host.administratorNames()).toEqual(["Admin One"]);
  });
});
