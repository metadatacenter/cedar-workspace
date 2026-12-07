import { TestBed } from "@angular/core/testing";
import { expect, it, vi } from "vitest";
import { Backend, HttpError } from "./backend.service";
import { DescriptionEditor } from "./description-editor";
import { Resource } from "./resource";
import { defined } from "../testing/defined";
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
