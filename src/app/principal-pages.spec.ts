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
