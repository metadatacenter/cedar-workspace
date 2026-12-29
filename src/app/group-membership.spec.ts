import { TestBed } from "@angular/core/testing";
import { provideRouter } from "@angular/router";
import { describe, expect, it, vi } from "vitest";
import { Backend, HttpError } from "./backend.service";
import { Confirmation } from "./confirmation";
import { Groups, CallerMembership } from "./groups";
import { host } from "../testing/host";
import { deferredCall } from "../testing/deferred";
import { instance } from "../testing/instance";

const group = { "@id": "team", "schema:name": "Team" };
const otherGroup = { "@id": "other", "schema:name": "Other" };
const me = { user: { "@id": "me" }, member: true, administrator: true };
const admin = { user: { "@id": "admin" }, member: true, administrator: true };

async function render(
  membership: unknown = { member: false, administrator: false },
) {
  const readMembership = vi.fn(async (): Promise<unknown> => membership);
  const request = vi.fn(
    async (path: string): Promise<{ data: unknown; etag?: string }> => {
      if (path.endsWith("/membership/me"))
        return { data: await readMembership() };
      if (path.endsWith("/users")) throw new HttpError(403, "Forbidden");
      if (path.endsWith("/groups?limit=500"))
        return { data: { groups: [group, otherGroup] } };
      return {
        data: path.endsWith("/other") ? otherGroup : group,
        etag: '"1"',
      };
    },
  );
  TestBed.configureTestingModule({
    providers: [
      // The page's header links to the listing.
      provideRouter([]),
      {
        provide: Backend,
        useValue: {
          init: async () => true,
          request,
          profile: { "@id": "me" },
          config: { groupRestAPI: "https://groups.example", resourceRestAPI: "https://resource.example" },
        },
      },
    ],
  });
  const fixture = TestBed.createComponent(Groups);
  fixture.detectChanges();
  await vi.waitFor(() => expect(fixture.componentInstance.ready()).toBe(true));
  await fixture.whenStable();
  return {
    fixture,
    host: fixture.componentInstance,
    request,
    readMembership,
    el: host(fixture),
  };
}

describe("the caller's group membership", () => {
  it.each([
    [
      false,
      "You are not a member of this group. You can view its name and description.",
    ],
    [true, "You are a member of this group, but not a Group Administrator."],
  ] as const)(
    "explains membership %s without exposing a roster or enabling writes",
    async (member, message) => {
      const { fixture, host, el } = await render({
        member,
        administrator: false,
      });
      await host.select(group);
      await fixture.whenStable();
      expect(el.textContent).toContain(message);
      expect(el.textContent).toContain(
        "Only administrators of this group can view its member list.",
      );
      // The details are read-only rather than disabled, so a long name can still be focused,
      // scrolled and selected.
      for (const id of ["#group-name", "#group-description"]) {
        const field = el.querySelector(id);
        if (!(field instanceof HTMLInputElement || field instanceof HTMLTextAreaElement))
          throw new Error(`Expected a text field at ${id}`);
        expect(field.readOnly).toBe(true);
        expect(field.disabled).toBe(false);
        expect(field.classList.contains("is-read-only")).toBe(true);
      }
      expect(el.querySelector(".groups-member-count")).toBeNull();
      expect(el.querySelector(".groups-add-member")).toBeNull();
      expect(host.canAdmin).toBe(false);
      instance(el.querySelector("#delete-group-tab"), HTMLButtonElement, "Delete tab").click();
      await fixture.whenStable();
      expect(el.textContent).toContain(message);
      expect(el.textContent).toContain(
        "Only administrators of this group can delete it.",
      );
      expect(el.querySelector(".groups-delete-button")).toBeNull();
    },
  );

  it.each([404, 403, 500, "malformed", "partial", "missing"])(
    "keeps membership unknown after %s and preserves group details",
    async (outcome) => {
      const { fixture, host, el, readMembership } = await render();
      host.callerMembership.set({ member: false, administrator: false });
      readMembership.mockImplementation(async () => {
        if (typeof outcome === "number")
          throw new HttpError(outcome, "Unavailable");
        return outcome === "malformed"
          ? { member: "false", administrator: false }
          : outcome === "partial"
            ? { member: false }
            : undefined;
      });
      await host.select(group);
      await fixture.whenStable();
      expect(host.callerMembership()).toBeNull();
      expect(host.selected()).toEqual(group);
      expect(host.error()).toBe("");
      expect(el.textContent).toContain(
        "You can view this group's name and description.",
      );
      expect(el.textContent).not.toContain("You are not a member");
      expect(el.textContent).not.toContain("You are a member");
      expect(host.canAdmin).toBe(false);
    },
  );

  it("leaves a group once, and only when the person may and says so", async () => {
    const { host, request, fixture, el } = await render({ member: true, administrator: false });
    const confirm = vi.spyOn(TestBed.inject(Confirmation), "confirm").mockResolvedValue(false);
    await host.select(group);
    await fixture.whenStable();
    const left = () => request.mock.calls.filter((call: unknown[]) => call[1] === "DELETE").map(([path]) => path);
    expect(host.canLeave()).toBe(true);
    await host.leave();
    expect(left()).toEqual([]);

    // The membership can change while the question is open.
    confirm.mockImplementationOnce(async () => {
      host.callerMembership.set({ member: true, administrator: true });
      return true;
    });
    await host.leave();
    expect(left()).toEqual([]);

    host.callerMembership.set({ member: true, administrator: false });
    confirm.mockResolvedValue(true);
    await host.leave();
    expect(left()).toEqual(["https://groups.example/groups/team/membership/me"]);
    expect(host.callerMembership()).toEqual({ member: false, administrator: false });
    expect(host.canLeave()).toBe(false);
    await host.leave();
    expect(left()).toHaveLength(1);
    await fixture.whenStable();
    expect(el.textContent).toContain("You are not a member of this group.");
  });

  it.each([
    ["names", { administrators: [{ firstName: "Sam", lastName: "Curator" }, { firstName: "Ana" }, {}] }, ["Ana", "Sam Curator", "Unnamed user"]],
    ["no list", {}, []],
    ["a name that is no text", { administrators: [{ firstName: 7 }] }, []],
    ["an entry that is no person", { administrators: ["Sam"] }, []],
  ] as const)("shows a member who runs the group, given %s", async (_, answer, names) => {
    const { host, request } = await render({ member: true, administrator: false });
    const others = request.getMockImplementation()!;
    request.mockImplementation(async (path) =>
      path.endsWith("/administrators") ? { data: answer } : others(path),
    );
    await host.select(group);
    expect(host.administratorNames()).toEqual(names);
    expect(host.error()).toBe("");
  });

  it("asks who runs a group only for its members", async () => {
    const { host, request } = await render({ member: false, administrator: false });
    await host.select(group);
    expect(request.mock.calls.some(([path]) => path.endsWith("/administrators"))).toBe(false);
  });

  it("does not carry membership into another group or accept a late reply", async () => {
    const { host, readMembership } = await render();
    await host.select(group);
    const membership = deferredCall<CallerMembership>("membership read");
    readMembership.mockImplementationOnce(membership.answer);
    const oldSelection = host.select(group);
    await vi.waitFor(() => expect(membership.called()).toBe(true));
    expect(host.callerMembership()).toBeNull();
    readMembership.mockResolvedValue({ member: true, administrator: false });
    await host.select(otherGroup);
    membership.resolve({ member: false, administrator: false });
    await oldSelection;
    expect(host.selected()).toEqual(otherGroup);
    expect(host.callerMembership()).toEqual({
      member: true,
      administrator: false,
    });
  });

  it("keeps the built-in group explanation and hides its roster", async () => {
    const { host, request, fixture, el } = await render();
    const everyone = { ...group, specialGroup: "EVERYBODY" };
    request.mockResolvedValueOnce({ data: everyone, etag: '"1"' });
    await host.select(everyone);
    await fixture.whenStable();
    expect(el.textContent).toContain(
      "This built-in group contains every CEDAR user and cannot be changed.",
    );
    expect(el.textContent).not.toContain("You are not a member");
    expect(
      request.mock.calls.some(([path]) => path.endsWith("/team/users")),
    ).toBe(false);
    expect(host.canAdmin).toBe(false);
  });

  it.each(["demote", "remove"])(
    "updates own status after self-%s without retaining the roster",
    async (action) => {
      const { host, request } = await render();
      host.selected.set(group);
      host.members.set([me, admin]);
      host.memberEtag = '"1"';
      host.callerMembership.set({ member: true, administrator: true });
      vi.spyOn(TestBed.inject(Confirmation), "confirm").mockResolvedValue(true);
      const users =
        action === "demote"
          ? [{ ...me, administrator: false }, admin]
          : [admin];
      request.mockResolvedValueOnce({ data: { users }, etag: '"2"' });
      if (action === "demote") await host.toggleAdmin(me);
      else await host.removeMember(me);
      expect(host.callerMembership()).toEqual({
        member: action === "demote",
        administrator: false,
      });
      expect(host.members()).toBeNull();
      expect(host.restricted()).toBe(true);
      expect(host.canAdmin).toBe(false);
      // The page reads the person's own groups when it opens, and asks about none of them again.
      expect(request.mock.calls.map(([path]) => path).filter((path) => path.endsWith("/membership/me"))).toEqual([
        "https://groups.example/groups/membership/me",
      ]);
    },
  );
});
