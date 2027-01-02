import { describe, expect, it, vi } from "vitest";
import { testConfig } from "../testing/config";
import { UserSearch } from "./user-search";

const users: { "@id": string; "schema:name": string; firstName: string; lastName: string; email?: string }[] = [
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
      { id: "ann", name: "Ann Abbott", label: "Ann Abbott" },
      { id: "joanna", name: "Joanna Brandt", label: "Joanna Brandt" },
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
    expect(await find("brandt, jo")).toEqual([{ id: "joanna", name: "Joanna Brandt", label: "Joanna Brandt" }]);
  });
  it("leaves out the users excluded", async () => {
    const { search, find } = rig();
    expect(await find("ann", "ann")).toEqual([{ id: "joanna", name: "Joanna Brandt", label: "Joanna Brandt" }]);
    expect(search.user("ann")).toBeUndefined();
  });
  it("does not publish excluded matches or choices after cancellation", async () => {
    const { search } = rig();
    const omitted = vi.fn();
    const controller = new AbortController();
    const pending = search.excluding(new Set(["ann"]), omitted)("ann", controller.signal);
    controller.abort();
    expect(await pending).toEqual([]);
    expect(omitted).not.toHaveBeenCalled();
    expect(search.user("joanna")).toBeUndefined();
  });
  it("reads under the signal it is given", async () => {
    const { request, search } = rig();
    const { signal } = new AbortController();
    await search.excluding(new Set())("ann", signal);
    expect(request.mock.calls[0]?.[4]).toBe(signal);
  });
  it("shows the email address the server sends for people of the same name, and searches by name alone", async () => {
    const { request, search, find } = rig();
    const kim = { "@id": "kim", "schema:name": "Kim Lee", firstName: "Kim", lastName: "Lee", email: "kim@example.org" };
    const other = { ...kim, "@id": "other", email: "klee@example.org" };
    request.mockResolvedValue({ data: { users: [kim, other] } });
    expect(await find("kim")).toEqual([
      { id: "kim", name: "Kim Lee", label: "Kim Lee (kim@example.org)" },
      { id: "other", name: "Kim Lee", label: "Kim Lee (klee@example.org)" },
    ]);
    // One who is on the list already is not offered again. The address still says who the other is.
    expect(await find("kim", "kim")).toEqual([{ id: "other", name: "Kim Lee", label: "Kim Lee (klee@example.org)" }]);
    expect(await find("example")).toEqual([]);
    expect(search.label(users[0]!)).toBe("Ann Abbott");
  });
});
