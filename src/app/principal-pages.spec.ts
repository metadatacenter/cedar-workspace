import { describe, expect, it, vi } from "vitest";
import { principalPages } from "./principal-pages";
import type { Backend } from "./backend.service";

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
      { request } as Pick<Backend, "request">,
      "/users",
      "users",
      "Invalid response",
    );
    expect(result.data.users.map((x) => x["@id"])).toEqual(["a", "b"]);
    expect(request.mock.calls.map((x) => x[0])).toEqual([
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
        { request } as Pick<Backend, "request">,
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
        { request } as Pick<Backend, "request">,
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
        request: vi.fn(async (path: string) => ({ data: replies[path] })),
      } as unknown as Pick<Backend, "request">,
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
