import { TestBed } from "@angular/core/testing";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { Backend, HttpError } from "./backend.service";
import {
  ResourceMoves,
  validMoveShape,
  validMoveTarget,
} from "./resource-moves";
import { Resource } from "./resource";
import { provideWorkspaceTranslations } from "./i18n";
import en from "../assets/i18n/en.json";
import hu from "../assets/i18n/hu.json";
import { defined } from "../testing/defined";
import { jsonObject } from "../testing/json-object";
const item = (id: string): Resource => ({
  "@id": id,
  resourceType: "instance",
  currentUserPermissions: { capabilities: ["moveResource"] },
});
const target: Resource = {
  "@id": "target",
  resourceType: "folder",
  currentUserPermissions: { capabilities: ["moveIntoFolder"] },
  pathInfo: [
    { "@id": "home", resourceType: "folder" },
    { "@id": "target", resourceType: "folder" },
  ],
};
/**
 * The server calls a move makes, answering with the target folder and each resource where it was
 * found. A spec can answer with a body no valid answer holds.
 */
const backend = (revision: (r: Resource) => string) => ({
  request: vi
    .fn<(path: string, method?: string, body?: unknown, etag?: string | null) => Promise<{ data: unknown }>>()
    .mockResolvedValue({ data: target }),
  report: vi.fn<(r: Resource) => Promise<{ data: unknown }>>(async (r) => ({
    data: {
      ...r,
      pathInfo: r.pathInfo ?? [{ "@id": "home", resourceType: "folder" }],
    },
  })),
  snapshot: vi.fn<(r: Resource) => Promise<{ data: unknown; etag: string | null }>>(async (r) => ({
    data: r,
    etag: revision(r),
  })),
});
describe("group resource moves", () => {
  let api: ReturnType<typeof backend>;
  beforeEach(() => {
    api = backend((r) => '"' + r["@id"] + '"');
    TestBed.configureTestingModule({
      providers: [{ provide: Backend, useValue: api }],
    });
  });
  it("uses each resource revision and reports partial failure without retrying", async () => {
    api.request.mockImplementation(async (path, method, body) => {
      if (method === "POST" && jsonObject(body, "move command")["@id"] === "b")
        throw new Error("stale revision");
      return { data: target };
    });
    const result = await TestBed.inject(ResourceMoves).move(
      [item("a"), item("b")],
      "target",
    );
    expect(result.moved).toEqual(["a"]);
    expect(defined(result.failed[0], "first failure").message).toBe("stale revision");
    expect(api.request).toHaveBeenCalledWith(
      "/command/move-resource-to-folder",
      "POST",
      { "@id": "a", targetFolderId: "target" },
      '"a"',
    );
    expect(api.request.mock.calls.filter((c) => c[1] === "POST")).toHaveLength(
      2,
    );
  });
  it.each(["permission", "revision"])(
    "does not start writes when preflight fails: %s",
    async (reason) => {
      if (reason === "permission")
        api.report.mockResolvedValue({
          data: { ...item("b"), currentUserPermissions: { capabilities: [] } },
        });
      else api.snapshot.mockResolvedValue({ data: item("b"), etag: null });
      await expect(
        TestBed.inject(ResourceMoves).move([item("a"), item("b")], "target"),
      ).rejects.toThrow();
      expect(
        api.request.mock.calls.filter((c) => c[1] === "POST"),
      ).toHaveLength(0);
    },
  );
  it("rejects moving a folder into its descendant", async () => {
    api.request.mockResolvedValue({
      data: {
        ...target,
        pathInfo: [{ ...item("parent"), resourceType: "folder" }],
      },
    });
    await expect(
      TestBed.inject(ResourceMoves).move(
        [{ ...item("parent"), resourceType: "folder" }],
        "target",
      ),
    ).rejects.toThrow();
    expect(api.snapshot).not.toHaveBeenCalled();
  });
  it("checks current placement after a lost reply and does not repeat a committed move", async () => {
    let committed = false;
    api.report.mockImplementation(async (r) => ({
      data: {
        ...r,
        pathInfo: [
          { "@id": committed ? "target" : "home", resourceType: "folder" },
          r,
        ],
      },
    }));
    api.request.mockImplementation(async (_path, method) => {
      if (method === "POST") {
        committed = true;
        throw new Error("Lost reply");
      }
      return { data: target };
    });
    const moves = TestBed.inject(ResourceMoves);
    expect((await moves.move([item("a")], "target")).failed).toHaveLength(1);
    expect((await moves.move([item("a")], "target")).moved).toEqual(["a"]);
    expect(api.request.mock.calls.filter((c) => c[1] === "POST")).toHaveLength(
      1,
    );
  });
  it.each([
    undefined,
    [],
    [{ "@id": "a" }],
    [{ "@id": "" }],
    [{ "@id": 5 }],
    [null],
  ])(
    "does not write when the current parent is missing or malformed: %j",
    async (pathInfo) => {
      api.report.mockResolvedValue({ data: { ...item("a"), pathInfo } });
      await expect(
        TestBed.inject(ResourceMoves).move([item("a")], "target"),
      ).rejects.toThrow("current folder could not be confirmed");
      expect(
        api.request.mock.calls.filter((c) => c[1] === "POST"),
      ).toHaveLength(0);
    },
  );
  it("does not write when an entry of the current path has a blank identity", async () => {
    api.report.mockResolvedValue({
      data: {
        ...item("a"),
        pathInfo: [{ "@id": "home" }, { "@id": " " }, item("a")],
      },
    });
    await expect(
      TestBed.inject(ResourceMoves).move([item("a")], "target"),
    ).rejects.toThrow("current folder could not be confirmed");
    expect(api.request.mock.calls.filter((c) => c[1] === "POST")).toHaveLength(
      0,
    );
  });
  it("moves a selected folder once with a selected item deep inside it", async () => {
    const parent: Resource = { ...item("parent"), resourceType: "folder" };
    const paths: Record<string, Resource[]> = {
      parent: [{ "@id": "home", resourceType: "folder" }, parent],
      child: [
        { "@id": "home", resourceType: "folder" },
        parent,
        { "@id": "middle", resourceType: "folder" },
        item("child"),
      ],
      other: [{ "@id": "home", resourceType: "folder" }, item("other")],
    };
    api.report.mockImplementation(async (r) => ({
      data: { ...r, pathInfo: paths[r["@id"]] },
    }));
    const result = await TestBed.inject(ResourceMoves).move(
      [item("child"), parent, item("other")],
      "target",
    );
    expect(
      api.request.mock.calls
        .filter((c) => c[1] === "POST")
        .map((c) => jsonObject(c[2], "move command")["@id"]),
    ).toEqual(["parent", "other"]);
    expect(result.moved).toEqual(["parent", "child", "other"]);
  });
  const posted = () =>
    api.request.mock.calls
      .filter((c) => c[1] === "POST")
      .map((c) => jsonObject(c[2], "move command")["@id"]);
  const failures = (result: { failed: { resource: Resource; message: string }[] }) =>
    result.failed.map((f) => [f.resource["@id"], f.message]);
  it.each([
    ["an unknown outcome", new HttpError(503, "Service unavailable")],
    ["no answer", new HttpError(0, "Unreachable")],
  ])("goes on after %s, because each move stands alone", async (_, error) => {
    api.request.mockImplementation(async (_path, method, body) => {
      if (method === "POST" && jsonObject(body, "move command")["@id"] === "b") throw error;
      return { data: target };
    });
    const result = await TestBed.inject(ResourceMoves).move(
      [item("a"), item("b"), item("c")],
      "target",
    );
    expect(posted()).toEqual(["a", "b", "c"]);
    expect(result.moved).toEqual(["a", "c"]);
    expect(failures(result)).toEqual([["b", error.message]]);
  });
  it("sends no more moves after the session ended, and says which were not attempted", async () => {
    const error = new HttpError(401, "Session expired");
    api.request.mockImplementation(async (_path, method, body) => {
      if (method === "POST" && jsonObject(body, "move command")["@id"] === "b") throw error;
      return { data: target };
    });
    const result = await TestBed.inject(ResourceMoves).move(
      [item("a"), item("b"), item("c"), item("d")],
      "target",
    );
    expect(posted()).toEqual(["a", "b"]);
    expect(result.moved).toEqual(["a"]);
    expect(failures(result)).toEqual([
      ["b", error.message],
      ["c", en.Explorer.MoveNotAttempted],
      ["d", en.Explorer.MoveNotAttempted],
    ]);
  });
  it("goes on after a move the server refused", async () => {
    api.request.mockImplementation(async (_path, method, body) => {
      if (method === "POST" && jsonObject(body, "move command")["@id"] === "a")
        throw new HttpError(412, "Changed");
      return { data: target };
    });
    const result = await TestBed.inject(ResourceMoves).move([item("a"), item("b")], "target");
    expect(posted()).toEqual(["a", "b"]);
    expect(result.moved).toEqual(["b"]);
    expect(failures(result)).toEqual([["a", "Changed"]]);
  });
  it("reports the selected items inside a folder that did not move as not moved", async () => {
    const parent: Resource = { ...item("parent"), resourceType: "folder" };
    api.report.mockImplementation(async (r) => ({
      data: {
        ...r,
        pathInfo:
          r["@id"] === "child"
            ? [{ "@id": "home", resourceType: "folder" }, parent, item("child")]
            : [{ "@id": "home", resourceType: "folder" }, r],
      },
    }));
    api.request.mockImplementation(async (_path, method, body) => {
      if (method === "POST" && jsonObject(body, "move command")["@id"] === "parent")
        throw new HttpError(403, "Refused");
      return { data: target };
    });
    const result = await TestBed.inject(ResourceMoves).move(
      [parent, item("child"), item("other")],
      "target",
    );
    expect(posted()).toEqual(["parent", "other"]);
    expect(result.moved).toEqual(["other"]);
    expect(failures(result)).toEqual([
      ["parent", "Refused"],
      ["child", "Refused"],
    ]);
  });
  it("moves an item selected twice once", async () => {
    const result = await TestBed.inject(ResourceMoves).move([item("a"), item("a")], "target");
    expect(posted()).toEqual(["a"]);
    expect(result).toEqual({ moved: ["a"], failed: [], target });
  });
  it.each([
    ["no path", { ...target, pathInfo: undefined }],
    ["a path with an unnamed entry", { ...target, pathInfo: [{ "@id": "home" }, {}] }],
    ["another folder", { ...target, "@id": "elsewhere" }],
    ["nothing", null],
  ])("does not move into a destination read back as %s", async (_, data) => {
    api.request.mockResolvedValue({ data });
    await expect(
      TestBed.inject(ResourceMoves).move([item("a")], "target"),
    ).rejects.toThrow(en.Explorer.MoveDestinationUnavailable);
    expect(api.report).not.toHaveBeenCalled();
  });
  it.each([
    ["a report of another item", "report"],
    ["a report without permissions", "permissions"],
    ["a snapshot of another item", "snapshot"],
    ["a blank revision", "revision"],
  ])("does not write after %s", async (_, defect) => {
    if (defect === "report")
      api.report.mockResolvedValue({ data: { ...item("b"), pathInfo: [{ "@id": "home" }, item("b")] } });
    if (defect === "permissions")
      api.report.mockResolvedValue({
        data: { "@id": "a", resourceType: "instance", pathInfo: [{ "@id": "home" }, item("a")] },
      });
    if (defect === "snapshot") api.snapshot.mockResolvedValue({ data: item("b"), etag: '"b"' });
    if (defect === "revision") api.snapshot.mockResolvedValue({ data: item("a"), etag: " " });
    await expect(
      TestBed.inject(ResourceMoves).move([item("a")], "target"),
    ).rejects.toThrow();
    expect(posted()).toEqual([]);
  });
  it("only the direct parent proves arrival, not a destination higher in the path", async () => {
    api.report.mockImplementation(async (r) => ({
      data: {
        ...r,
        pathInfo: [target, { "@id": "nested", resourceType: "folder" }, r],
      },
    }));
    expect(
      (await TestBed.inject(ResourceMoves).move([item("a")], "target")).moved,
    ).toEqual(["a"]);
    expect(api.request.mock.calls.filter((c) => c[1] === "POST")).toHaveLength(
      1,
    );
  });
});

it.each([false, true])(
  "preserves selected ancestor/descendant hierarchy when arrival is already confirmed: %s",
  async (alreadyThere) => {
    const parent: Resource = {
      ...item("parent"),
      resourceType: "folder",
      pathInfo: [
        alreadyThere ? target : { "@id": "home", resourceType: "folder" },
      ],
    };
    const child: Resource = { ...item("child"), pathInfo: [parent] };
    const api = backend(() => '"revision"');
    TestBed.configureTestingModule({
      providers: [{ provide: Backend, useValue: api }],
    });
    const result = await TestBed.inject(ResourceMoves).move(
      [child, parent],
      "target",
    );
    expect(api.request.mock.calls.filter((c) => c[1] === "POST")).toHaveLength(
      alreadyThere ? 0 : 1,
    );
    expect(result.moved).toEqual(["parent", "child"]);
  },
);

describe("move destinations", () => {
  const folder = (id: string, pathInfo?: Resource[]): Resource => ({
    "@id": id,
    resourceType: "folder",
    pathInfo,
  });
  it("accepts a folder outside every moved resource", () => {
    expect(
      validMoveShape(
        [item("a"), folder("b")],
        folder("target", [folder("home")]),
      ),
    ).toBe(true);
  });
  it("refuses a destination that is not a folder", () => {
    expect(validMoveShape([item("a")], { ...item("target") })).toBe(false);
  });
  it("refuses an empty move", () => {
    expect(validMoveShape([], folder("target"))).toBe(false);
  });
  it("refuses moving a folder into itself or below itself", () => {
    expect(validMoveShape([folder("target")], folder("target"))).toBe(false);
    expect(
      validMoveShape([item("a"), folder("b")], folder("target", [folder("b")])),
    ).toBe(false);
  });
  it("requires permission to move into the destination", () => {
    expect(validMoveTarget([item("a")], target)).toBe(true);
    expect(validMoveTarget([item("a")], folder("target"))).toBe(false);
  });
});

// A message about an item with no name calls it Untitled in the person's language.
for (const [language, words] of [["en", en], ["hu", hu]] as const)
  describe(`move refusals name an untitled item (${language})`, () => {
    it.each(["permission", "location"])("when the refusal concerns its %s", async (reason) => {
      const report = vi.fn(async (r: Resource) => ({
        data:
          reason === "permission"
            ? { ...r, currentUserPermissions: { capabilities: [] } }
            : { ...r, pathInfo: [] },
      }));
      TestBed.configureTestingModule({
        providers: [
          ...provideWorkspaceTranslations(language),
          {
            provide: Backend,
            useValue: { request: vi.fn().mockResolvedValue({ data: target }), report, snapshot: vi.fn() },
          },
        ],
      });
      await expect(TestBed.inject(ResourceMoves).move([item("a")], "target")).rejects.toThrow(
        words.Common.Untitled +
          ": " +
          (reason === "permission" ? words.Explorer.MoveDenied : words.Explorer.MoveLocationUnavailable),
      );
    });
  });
