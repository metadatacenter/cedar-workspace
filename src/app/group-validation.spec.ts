import { defined } from "../testing/defined";
import { describe, expect, it } from "vitest";
import {
  sameMembers,
  validGroup,
  validGroups,
  validMembers,
} from "./group-validation";
import type { Group, Member } from "./groups";

const team: Group = {
  "@id": "https://repo.example/groups/team",
  "schema:name": "Team",
};
const alice = { "@id": "https://repo.example/users/alice" };
const bob = { "@id": "https://repo.example/users/bob" };

describe("Group validation", () => {
  it("accepts a named group with or without a text description", () => {
    expect(validGroup(team)).toBe(true);
    expect(validGroup({ ...team, "schema:description": "About" })).toBe(true);
    expect(validGroup({ ...team, "schema:description": null })).toBe(true);
  });
  it("refuses a group without a name or with a description that is not text", () => {
    expect(validGroup({ ...team, "schema:name": " " })).toBe(false);
    expect(validGroup({ ...team, "schema:description": 3 })).toBe(false);
  });
  it("refuses a list that names a group twice or holds an invalid group", () => {
    expect(validGroups([team])).toBe(true);
    expect(validGroups([team, { ...team }])).toBe(false);
    expect(
      validGroups([team, { "@id": "https://repo.example/groups/other" }]),
    ).toBe(false);
  });
});

describe("Member validation", () => {
  const member = (
    user: unknown,
    administrator: unknown,
    isMember: unknown,
  ) => ({
    user,
    administrator,
    member: isMember,
  });
  it("accepts administrators and members", () => {
    expect(
      validMembers([member(alice, true, false), member(bob, false, true)]),
    ).toBe(true);
  });
  it("refuses a row whose roles are not flags", () => {
    expect(validMembers([member(alice, "yes", true)])).toBe(false);
    expect(validMembers([member(alice, true, 1)])).toBe(false);
  });
  it("refuses a row that is neither an administrator nor a member", () => {
    expect(validMembers([member(alice, false, false)])).toBe(false);
  });
  it("refuses a user listed twice", () => {
    expect(
      validMembers([
        member(alice, true, true),
        member({ ...alice }, false, true),
      ]),
    ).toBe(false);
  });
  it("compares rosters by user and roles, in any order", () => {
    const roster: Member[] = [
      { user: alice, administrator: true, member: true },
      { user: bob, administrator: false, member: true },
    ];
    expect(sameMembers([...roster].reverse(), roster)).toBe(true);
    expect(
      sameMembers(
        [
          { ...defined(roster[0], "member 0"), user: bob },
          { ...defined(roster[1], "member 1"), user: alice },
        ],
        roster,
      ),
    ).toBe(false);
    expect(
      sameMembers([{ ...defined(roster[0], "member 0"), administrator: false }, defined(roster[1], "member 1")], roster),
    ).toBe(false);
  });
});
