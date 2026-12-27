import { describe, expect, it, vi } from "vitest";
import { testConfig } from "../testing/config";
import { UserSearch } from "./user-search";

const users = [
  { "@id": "ann", "schema:name": "Ann Abbott", firstName: "Annette", lastName: "Abbott" },
  { "@id": "joanna", "schema:name": "Joanna Brandt", firstName: "Joanna", lastName: "Brandt" },
];
const rig = () => {
  const request = vi.fn().mockResolvedValue({ data: { users } });
  const search = new UserSearch<(typeof users)[number]>(
    { request, config: testConfig({ resourceRestAPI: "https://resource.example" }) },
    (user) => user["schema:name"],
    () => "Invalid response",
    () => "en",
  );
  const find = (text: string, ...excluded: string[]) =>
    search.excluding(new Set(excluded))(text, new AbortController().signal);
  return { request, search, find };
};

describe("user search", () => {
  it("offers the users found under the name the screen shows, and keeps them to choose from", async () => {
    const { search, find } = rig();
    expect(search.user("ann")).toBeUndefined();
    expect(await find("ANN")).toEqual([
      { id: "ann", label: "Ann Abbott" },
      { id: "joanna", label: "Joanna Brandt" },
    ]);
    expect(search.user("ann")).toBe(users[0]);
  });
  it("leaves out a user whose match is in a name the screen does not show", async () => {
    const { search, find } = rig();
    expect(await find("Annette")).toEqual([]);
    expect(search.user("ann")).toBeUndefined();
  });
  it("offers a user whose names were typed in another order", async () => {
    const { find } = rig();
    expect(await find("brandt, jo")).toEqual([{ id: "joanna", label: "Joanna Brandt" }]);
  });
  it("leaves out the users excluded", async () => {
    const { search, find } = rig();
    expect(await find("ann", "ann")).toEqual([{ id: "joanna", label: "Joanna Brandt" }]);
    expect(search.user("ann")).toBeUndefined();
  });
  it("reads under the signal it is given", async () => {
    const { request, search } = rig();
    const { signal } = new AbortController();
    await search.excluding(new Set())("ann", signal);
    expect(request.mock.calls[0]?.[4]).toBe(signal);
  });
});
