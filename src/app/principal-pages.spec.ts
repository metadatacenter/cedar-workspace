import { describe, expect, it, vi } from "vitest";
import { principalPageLimit, principalPages, usersNamed } from "./principal-pages";
import { testConfig } from "../testing/config";

const config = testConfig({ resourceRestAPI: "https://resource.example/" });

describe("principal paging", () => {
  it("keeps users from every page in order", async () => {
    const request = vi
      .fn()
      .mockResolvedValueOnce({
        data: {
          users: [{ "@id": "a" }],
          paging: { next: "/users?offset=1&limit=1" },
        },
      })
      .mockResolvedValueOnce({ data: { users: [{ "@id": "b" }], paging: {} } });
    const result = await principalPages<{ users: { "@id": string }[] }>(
      { request, config },
      "/users",
      "users",
      "Invalid response",
    );
    expect(result.data.users.map((x) => x["@id"])).toEqual(["a", "b"]);
    expect(request.mock.calls.map(([path]: unknown[]) => path)).toEqual([
      "/users",
      "/users?offset=1&limit=1",
    ]);
  });
  it("refuses a failed later page instead of displaying an incomplete selector", async () => {
    const request = vi
      .fn()
      .mockResolvedValueOnce({
        data: { groups: [], paging: { next: "/groups?offset=1" } },
      })
      .mockRejectedValueOnce(new Error("unavailable"));
    await expect(
      principalPages<{ groups: unknown[] }>(
        { request, config },
        "/groups",
        "groups",
        "Invalid pagination",
      ),
    ).rejects.toThrow("unavailable");
  });
  it("refuses a cyclic next link", async () => {
    const request = vi
      .fn()
      .mockResolvedValue({ data: { groups: [], paging: { next: "/groups" } } });
    await expect(
      principalPages<{ groups: unknown[] }>(
        { request, config },
        "/groups",
        "groups",
        "Invalid pagination",
      ),
    ).rejects.toThrow("pagination");
    expect(request).toHaveBeenCalledTimes(1);
  });
});

describe("principal paging rules", () => {
  const pages = (replies: Record<string, unknown>) =>
    principalPages<{ users: { "@id": string }[] }>(
      {
        request: vi.fn().mockImplementation(async (path: string) => ({ data: replies[path] })),
        config,
      },
      "/users",
      "users",
      "Invalid response",
    );
  it("refuses a later page that leads back to an earlier later page", async () => {
    await expect(
      pages({
        "/users": { users: [], paging: { next: "/b" } },
        "/b": { users: [], paging: { next: "/c" } },
        "/c": { users: [], paging: { next: "/b" } },
      }),
    ).rejects.toThrow("Invalid response");
  });
  it("refuses a later page without a body or without rows", async () => {
    for (const later of [undefined, { users: "none" }])
      await expect(
        pages({ "/users": { users: [], paging: { next: "/b" } }, "/b": later }),
      ).rejects.toThrow("Invalid response");
  });
  it("stops at a later page without paging", async () => {
    const result = await pages({
      "/users": { users: [{ "@id": "a" }], paging: { next: "/b" } },
      "/b": { users: [{ "@id": "b" }] },
    });
    expect(result.data.users).toEqual([{ "@id": "a" }, { "@id": "b" }]);
  });
});

describe("principal paging bounds", () => {
  it("recognises a next page that names the first page absolutely", async () => {
    const request = vi.fn().mockImplementation(async (path: string) => ({
      data:
        path === "/users?limit=500"
          ? { users: [{ "@id": "a" }], paging: { next: "https://resource.example/b" } }
          : { users: [], paging: { next: "https://resource.example/users?limit=500" } },
    }));
    await expect(
      principalPages<{ users: unknown[] }>({ request, config }, "/users?limit=500", "users", "Invalid response"),
    ).rejects.toThrow("Invalid response");
    expect(request.mock.calls.map(([path]: unknown[]) => path)).toEqual([
      "/users?limit=500",
      "https://resource.example/b",
    ]);
  });
  it("stops after the page limit", async () => {
    const request = vi.fn().mockImplementation(async (path: string) => ({
      data: { users: [{ "@id": path }], paging: { next: path + "x" } },
    }));
    await expect(
      principalPages<{ users: unknown[] }>({ request, config }, "/u", "users", "Invalid response"),
    ).rejects.toThrow("Invalid response");
    expect(request).toHaveBeenCalledTimes(principalPageLimit);
  });
  it("refuses a next page that is not an address", async () => {
    const request = vi.fn().mockResolvedValue({ data: { users: [], paging: { next: "http://[" } } });
    await expect(
      principalPages<{ users: unknown[] }>({ request, config }, "/users", "users", "Invalid response"),
    ).rejects.toThrow("Invalid response");
    expect(request).toHaveBeenCalledOnce();
  });
  it("reads every page under the signal it is given", async () => {
    const signal = new AbortController().signal;
    const request = vi
      .fn()
      .mockResolvedValueOnce({ data: { users: [], paging: { next: "/b" } } })
      .mockResolvedValueOnce({ data: { users: [] } });
    await principalPages<{ users: unknown[] }>({ request, config }, "/users", "users", "Invalid", signal);
    expect(request.mock.calls.map((call: unknown[]) => call[4])).toEqual([signal, signal]);
  });
  it("refuses a next page that downgrades HTTPS to HTTP or leaves the origin", async () => {
    for (const next of [
      "http://groups.example/groups?offset=100&limit=100",
      "https://other.example/groups?offset=100&limit=100",
    ]) {
      const request = vi.fn().mockResolvedValue({
        data: { groups: [{ "@id": "a" }], paging: { next } },
      });
      await expect(
        principalPages<{ groups: unknown[] }>(
          { request, config },
          "https://groups.example/groups?limit=500",
          "groups",
          "Invalid response",
        ),
      ).rejects.toThrow("Invalid response");
      expect(request).toHaveBeenCalledOnce();
    }
  });
});

describe("users found by name", () => {
  const page = (ids: string[], next?: string) => ({
    data: { users: ids.map((id) => ({ "@id": id })), paging: { next } },
  });
  /** A server that gives each reply in turn. */
  const rig = (...replies: unknown[]) => {
    const request = vi.fn();
    for (const reply of replies)
      if (reply instanceof Error) request.mockRejectedValueOnce(reply);
      else request.mockResolvedValueOnce(reply);
    return {
      find: async (text = "a", excluded: string[] = []) => {
        const accept = (user: { "@id": string }) => !excluded.includes(user["@id"]);
        const users = await usersNamed({ request, config }, text, accept, 2, "Invalid response");
        return users.map((user) => user["@id"]);
      },
      paths: () => request.mock.calls.map(([path]: unknown[]) => path),
    };
  };

  it("sends the text as one encoded parameter", async () => {
    const { find, paths } = rig(page([]));
    expect(await find("O'Neil & Søn #1+%")).toEqual([]);
    expect(paths()).toEqual(["/users?limit=50&q=O'Neil%20%26%20S%C3%B8n%20%231%2B%25"]);
  });
  it("stops once enough users are found", async () => {
    const { find, paths } = rig(page(["1", "2", "3"], "/users?q=a&offset=3"));
    expect(await find()).toEqual(["1", "2", "3"]);
    expect(paths()).toHaveLength(1);
  });
  it("reads on past users who are left out until enough are found or none remain", async () => {
    const { find, paths } = rig(
      page(["1", "2"], "/users?q=a&offset=2"),
      page(["2", "3"], "/users?q=a&offset=4"),
      page(["4"]),
    );
    expect(await find("a", ["1", "2"])).toEqual(["3", "4"]);
    expect(paths().slice(1)).toEqual(["/users?q=a&offset=2", "/users?q=a&offset=4"]);
  });
  it("refuses a page that is not a list of distinct users, and a later page that fails", async () => {
    for (const users of [undefined, "none", [null], [{ "@id": "1" }, { "@id": "1" }]])
      await expect(rig({ data: { users } }).find()).rejects.toThrow("Invalid response");
    await expect(
      rig(page(["1"], "/users?q=a&offset=1"), new Error("unavailable")).find(),
    ).rejects.toThrow("unavailable");
  });
});
