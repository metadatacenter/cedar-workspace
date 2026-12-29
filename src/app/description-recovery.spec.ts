import { TestBed } from "@angular/core/testing";
import { provideRouter } from "@angular/router";
import { describe, expect, it, vi } from "vitest";
import { Backend, HttpError, type Reply } from "./backend.service";
import { DescriptionEditor } from "./description-editor";
import { Resource } from "./resource";
import { Workspace } from "./workspace";
import { testConfig } from "../testing/config";
import { defined } from "../testing/defined";
import { deferred } from "../testing/deferred";
import { host } from "../testing/host";
import { instance } from "../testing/instance";

for (const status of [0, 200, 403, 409, 412, 428, 500]) {
  it(`description recovery after ${status} keeps the draft and replaces the rejected revision`, async () => {
    const resource: Resource = {
      "@id": "item",
      resourceType: "element",
      "schema:name": "Item",
      "schema:description": "original",
      currentUserPermissions: { capabilities: ["updateResource"] },
    };
    const api = {
      path: Backend.prototype.path,
      snapshot: vi.fn().mockResolvedValue({ data: resource, etag: '"old"' }),
      request: vi.fn().mockRejectedValue(new HttpError(status, "Refused")),
    };
    TestBed.configureTestingModule({
      providers: [{ provide: Backend, useValue: api }],
    });
    const fixture = TestBed.createComponent(DescriptionEditor);
    fixture.componentRef.setInput("resource", resource);
    fixture.detectChanges();
    const editor = fixture.componentInstance;
    await vi.waitFor(() => expect(editor.snapshot()).not.toBeNull());
    editor.draft.set("my draft");
    await editor.save();
    await editor.save();
    expect(api.request).toHaveBeenCalledTimes(1);
    fixture.detectChanges();
    expect(
      instance(host(fixture).querySelector("button.primary"), HTMLButtonElement, "primary button").disabled,
    ).toBe(true);
    expect(host(fixture).textContent).toContain("Retry");
    api.snapshot.mockRejectedValueOnce(new Error("Offline"));
    await editor.load(true);
    await editor.save();
    expect(api.request).toHaveBeenCalledTimes(1);
    expect(editor.draft()).toBe("my draft");
    api.snapshot.mockResolvedValue({
      data: { ...resource, "schema:description": "someone else's edit" },
      etag: '"new"',
    });
    await editor.load(true);
    expect(editor.draft()).toBe("my draft");
    expect(editor.dirty).toBe(true);
    api.request.mockResolvedValue({ data: resource, etag: '"saved"' });
    await editor.save();
    expect(defined(api.request.mock.calls[1], "second request")[3]).toBe('"new"');
    fixture.destroy();
  });
}

it("saves the description alone, so a resource without a name keeps none", async () => {
  const resource: Resource = {
    "@id": "item",
    resourceType: "element",
    "schema:description": "original",
    currentUserPermissions: { capabilities: ["updateResource"] },
  };
  const api = {
    path: Backend.prototype.path,
    snapshot: vi.fn().mockResolvedValue({ data: resource, etag: '"old"' }),
    request: vi.fn().mockResolvedValue({ data: resource, etag: '"saved"' }),
  };
  TestBed.configureTestingModule({
    providers: [{ provide: Backend, useValue: api }],
  });
  const fixture = TestBed.createComponent(DescriptionEditor);
  fixture.componentRef.setInput("resource", resource);
  fixture.detectChanges();
  const editor = fixture.componentInstance;
  await vi.waitFor(() => expect(editor.snapshot()).not.toBeNull());
  editor.draft.set("Edited");
  await editor.save();
  expect(api.request).toHaveBeenCalledWith(
    expect.any(String),
    "PATCH",
    { "schema:description": "Edited" },
    '"old"',
  );
  fixture.destroy();
});

it("puts only the new description and its modification into the row an instance's save changed", async () => {
  const listed: Resource = {
    "@id": "i1",
    resourceType: "instance",
    "schema:name": "Record",
    "schema:description": "old",
    "pav:lastUpdatedOn": "2026-12-01T10:00:00Z",
    "oslc:modifiedBy": "someone-else",
    lastUpdatedByUserName: "Someone Else",
    currentUserPermissions: { capabilities: ["readResource", "updateResource"] },
  };
  const folder: Resource = {
    "@id": "home",
    resourceType: "folder",
    "schema:name": "Home",
    currentUserPermissions: { capabilities: ["readResource", "createInFolder"] },
  };
  // The stored instance, as GET /template-instances/{id} returns it. Its fields are keyed by name.
  const stored = {
    "@context": { doi: "https://schema.example/doi" },
    "@id": "i1",
    "schema:isBasedOn": "t1",
    "schema:name": "Record",
    "schema:description": "old",
    "pav:lastUpdatedOn": "2026-12-01T10:00:00Z",
    "oslc:modifiedBy": "someone-else",
    doi: { "@value": "10.1234/abc" },
  };
  // The PATCH answers with the artifact's record, which says when and by whom it was modified.
  const record = {
    "@id": "i1",
    resourceType: "instance",
    "schema:name": "Record",
    "schema:description": "new description",
    "pav:lastUpdatedOn": "2026-12-11T09:00:00Z",
    "oslc:modifiedBy": "me",
  };
  const api = {
    init: vi.fn().mockResolvedValue(true),
    profile: { homeFolderId: "home", "@id": "me" },
    config: testConfig({
      templateDesignerFrontend: "https://designer.example",
      workspaceFrontend: "https://workspace.example",
      openViewBase: "https://openview.example",
    }),
    path: Backend.prototype.path,
    report: vi.fn(async (r: Resource) => ({ data: r })),
    snapshot: vi.fn(async () => ({ data: stored, etag: '"e1"' })),
    request: vi.fn(async (path: string, method?: string) => ({
      data:
        method === "PATCH"
          ? record
          : path.includes("/contents")
            ? { resources: [listed], totalCount: 1, pathInfo: [folder] }
            : path.startsWith("/search")
              ? { resources: [], totalCount: 0, pathInfo: [] }
              : folder,
      etag: '"e2"',
    })),
  };
  TestBed.configureTestingModule({
    providers: [provideRouter([]), { provide: Backend, useValue: api }],
  });
  const fixture = TestBed.createComponent(Workspace);
  fixture.detectChanges();
  const workspace = fixture.componentInstance;
  await vi.waitFor(() => expect(workspace.rows()).toHaveLength(1));
  await workspace.select(defined(workspace.rows()[0], "row"));
  fixture.detectChanges();
  const editor = defined(
    fixture.debugElement.query((node) => node.componentInstance instanceof DescriptionEditor),
    "description editor",
  ).componentInstance as DescriptionEditor;
  await vi.waitFor(() => expect(editor.snapshot()).not.toBeNull());
  editor.draft.set("new description");
  await editor.save();
  expect(api.request).toHaveBeenCalledWith(
    expect.any(String),
    "PATCH",
    { "schema:description": "new description" },
    '"e1"',
  );
  for (const resource of [workspace.rows()[0], workspace.selected()]) {
    const shown = defined(resource, "saved resource") as unknown as Record<string, unknown>;
    expect(shown["schema:description"]).toBe("new description");
    expect(shown["pav:lastUpdatedOn"]).toBe("2026-12-11T09:00:00Z");
    expect(shown["oslc:modifiedBy"]).toBe("me");
    for (const key of ["@context", "schema:isBasedOn", "doi"]) expect(shown).not.toHaveProperty(key);
  }
  // The editor still holds the stored document and its revision for the next edit.
  await vi.waitFor(() => expect(editor.snapshot()?.etag).toBe('"e1"'));
  fixture.destroy();
});

it("reloads description and ETag when the selected resource changes externally while clean", async () => {
  const initial: Resource = {
    "@id": "item",
    resourceType: "element",
    "schema:name": "Item",
    "schema:description": "before rename",
    "pav:lastUpdatedOn": "2026-12-01T10:00:00Z",
    currentUserPermissions: { capabilities: ["updateResource"] },
  };
  const renamed: Resource = {
    ...initial,
    "schema:description": "after rename",
    "pav:lastUpdatedOn": "2026-12-01T11:00:00Z",
  };
  const api = {
    path: Backend.prototype.path,
    snapshot: vi
      .fn()
      .mockResolvedValueOnce({ data: initial, etag: '"e1"' })
      .mockResolvedValueOnce({ data: renamed, etag: '"e2"' }),
    request: vi.fn(),
  };
  TestBed.configureTestingModule({
    providers: [{ provide: Backend, useValue: api }],
  });
  const fixture = TestBed.createComponent(DescriptionEditor);
  fixture.componentRef.setInput("resource", initial);
  fixture.detectChanges();
  const editor = fixture.componentInstance;
  await vi.waitFor(() => expect(editor.snapshot()?.etag).toBe('"e1"'));
  expect(editor.draft()).toBe("before rename");
  fixture.componentRef.setInput("resource", renamed);
  fixture.detectChanges();
  await vi.waitFor(() => expect(editor.snapshot()?.etag).toBe('"e2"'));
  expect(editor.draft()).toBe("after rename");
  expect(editor.dirty).toBe(false);
  fixture.destroy();
});

it("does not mark the description dirty when retrying a failed initial load", async () => {
  const resource: Resource = {
    "@id": "item",
    resourceType: "element",
    "schema:name": "Item",
    "schema:description": "stale listing",
    currentUserPermissions: { capabilities: ["updateResource"] },
  };
  const api = {
    path: Backend.prototype.path,
    snapshot: vi
      .fn()
      .mockRejectedValueOnce(new Error("Offline"))
      .mockResolvedValueOnce({ data: { ...resource, "schema:description": "fresh server" }, etag: '"e2"' }),
    request: vi.fn(),
  };
  TestBed.configureTestingModule({
    providers: [{ provide: Backend, useValue: api }],
  });
  const fixture = TestBed.createComponent(DescriptionEditor);
  fixture.componentRef.setInput("resource", resource);
  fixture.detectChanges();
  const editor = fixture.componentInstance;
  await vi.waitFor(() => expect(editor.error()).toBe("Offline"));
  await editor.retry();
  expect(editor.draft()).toBe("fresh server");
  expect(editor.dirty).toBe(false);
  fixture.destroy();
});

describe("a description that changed elsewhere", () => {
  const listed = (description: string, hour: number): Resource => ({
    "@id": "item",
    resourceType: "element",
    "schema:name": "Item",
    "schema:description": description,
    "pav:lastUpdatedOn": `2026-12-01T${hour}:00:00Z`,
    currentUserPermissions: { capabilities: ["updateResource"] },
  });
  /** An editor whose second read, of the changed description, waits for the test to answer it. */
  async function changed() {
    const second = deferred<Reply<Resource>>();
    const request = vi.fn().mockResolvedValue({ data: {}, etag: '"e3"' });
    TestBed.configureTestingModule({
      providers: [
        {
          provide: Backend,
          useValue: {
            path: Backend.prototype.path,
            snapshot: vi
              .fn()
              .mockResolvedValueOnce({ data: listed("before", 10), etag: '"e1"' })
              .mockReturnValueOnce(second.promise)
              .mockResolvedValue({ data: listed("typed", 12), etag: '"e3"' }),
            request,
          },
        },
      ],
    });
    const fixture = TestBed.createComponent(DescriptionEditor);
    fixture.componentRef.setInput("resource", listed("before", 10));
    fixture.detectChanges();
    const editor = fixture.componentInstance;
    await vi.waitFor(() => expect(editor.snapshot()?.etag).toBe('"e1"'));
    fixture.componentRef.setInput("resource", listed("after", 11));
    fixture.detectChanges();
    await fixture.whenStable();
    const box = (fixture.nativeElement as HTMLElement).querySelector("textarea")!;
    const answer = () => second.resolve({ data: listed("after", 11), etag: '"e2"' });
    return { fixture, editor, box, request, answer, refuse: second.reject };
  }

  it("is read without disabling the box, so the box keeps its focus", async () => {
    const { fixture, editor, box, answer } = await changed();
    expect(box.disabled).toBe(false);
    expect(editor.busy()).toBe(false);
    answer();
    await vi.waitFor(() => expect(editor.draft()).toBe("after"));
    expect(editor.snapshot()?.etag).toBe('"e2"');
    fixture.destroy();
  });

  it("does not replace what was typed meanwhile, which is saved on the revision it began from", async () => {
    const { fixture, editor, request, answer } = await changed();
    editor.draft.set("typed");
    answer();
    await fixture.whenStable();
    expect(editor.draft()).toBe("typed");
    await editor.save();
    expect(request).toHaveBeenCalledWith(expect.anything(), "PATCH", { "schema:description": "typed" }, '"e1"');
    fixture.destroy();
  });

  it("keeps the description it holds, and says nothing, when it cannot be read", async () => {
    const { fixture, editor, refuse } = await changed();
    refuse(new Error("Offline"));
    await fixture.whenStable();
    expect(editor.draft()).toBe("before");
    expect(editor.error()).toBe("");
    fixture.destroy();
  });

  it("ignores whitespace-only description edits and trims before PATCH", async () => {
    const { fixture, editor, request } = await changed();
    editor.snapshot.set({
      data: { ...editor.snapshot()!.data, "schema:description": "" },
      etag: '"e1"',
    });
    editor.draft.set("   \n\t  ");
    expect(editor.dirty).toBe(false);
    await editor.save();
    expect(request).not.toHaveBeenCalledWith(expect.anything(), "PATCH", expect.anything(), expect.anything());

    editor.draft.set("  trimmed text  ");
    expect(editor.dirty).toBe(true);
    await editor.save();
    expect(request).toHaveBeenCalledWith(
      expect.anything(),
      "PATCH",
      { "schema:description": "trimmed text" },
      '"e1"',
    );
    fixture.destroy();
  });
});
