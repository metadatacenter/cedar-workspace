import { TestBed } from "@angular/core/testing";
import { Backend } from "./backend.service";
import { afterEach, expect, it, vi } from "vitest";
import { metadataCreateRig, metadataRig } from "./testing/metadata-fixture";
import { Router } from "@angular/router";
import { HttpError } from "./backend.service";
import {
  metadataDraftScope,
  draftTemplate,
  readMetadataDraft,
  MetadataDraftStore,
} from "./metadata-draft";
import { defined } from "../testing/defined";
import { deferredCall } from "../testing/deferred";
import type { CeeJsonObject } from "cedar-embeddable-editor";
import { jsonObject } from "../testing/json-object";

afterEach(() => {
  sessionStorage.clear();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

type Rig = Awaited<ReturnType<typeof metadataRig>>;
/** The last write the page sent: what it wrote and the revision it named. */
function lastWrite(m: Rig) {
  const [, , body, etag] = defined(
    m.request.mock.calls.filter((call) => call[1] === "PUT").at(-1),
    "write",
  );
  return { body: jsonObject(body, "written instance"), etag };
}

it("offers the draft after recreation and restores it only on explicit request", async () => {
  const m = await metadataRig("edit", true);
  m.edit();
  m.editContent("Unsaved value");
  const next = await m.recreate();
  expect(next.name).toBe("Original");
  expect(next.recoveryDraft()?.name).toBe("Unsaved");
  await next.save();
  expect(
    m.request.mock.calls.every((call) => !call[1] || call[1] === "GET"),
  ).toBe(true);
  await next.restoreRecovery();
  expect(next.name).toBe("Unsaved");
  expect(next.dirty()).toBe(true);
  expect(next.state.reloadRequired()).toBe(false);
  await next.save();
  expect(m.request.mock.calls.find((call) => call[1] === "PUT")?.[3]).toBe(
    '"revision"',
  );
  // The save writes the restored draft, its form content as well as its name.
  expect(lastWrite(m).body["schema:name"]).toBe("Unsaved");
  expect(lastWrite(m).body.Value).toEqual({ "@value": "Unsaved value" });
  next.ngOnDestroy();
});

for (const change of ["revision", "permission"] as const)
  it(`retains restored input and blocks a write after a ${change} change`, async () => {
    const m = await metadataRig("edit", true);
    m.edit();
    if (change === "revision") m.revision('"newer"');
    else m.access(false);
    const next = await m.recreate();
    await next.restoreRecovery();
    expect(next.name).toBe("Unsaved");
    // Only lost access can be rechecked; a changed copy needs the reload.
    expect(next.canRecheckAccess()).toBe(change === "permission");
    expect(next.canSignInAgain).toBe(change === "permission");
    expect(next.saveStatus).toBe(
      change === "permission" ? "Metadata.SavingBlocked" : "Metadata.ReloadRequired",
    );
    m.request.mockClear();
    await next.save();
    expect(m.request).not.toHaveBeenCalled();
    next.ngOnDestroy();
  });

it("restores a save that met a conflict as one, which only a reload resolves", async () => {
  const m = await metadataRig("edit", true);
  m.edit();
  const server = defined(m.request.getMockImplementation(), "server");
  m.request.mockImplementation(async (...args) => {
    if (args[1] === "PUT") throw new HttpError(412, "Changed");
    return server(...args);
  });
  await m.host.save();
  m.revision('"newer"');
  const next = await m.recreate();
  await next.restoreRecovery();
  expect(next.name).toBe("Unsaved");
  expect(next.state.reloadRequired()).toBe(true);
  // As before the browser reload, the conflict offers the reload alone.
  expect(next.canCheckSave()).toBe(false);
  expect(next.canRecheckAccess()).toBe(false);
  expect(next.canSignInAgain).toBe(false);
  expect(next.saveStatus).toBe("Metadata.ReloadRequired");
  next.ngOnDestroy();
});

for (const status of [0, 401, 403, 503])
  it(`retains update outcome evidence through reload after ${status}`, async () => {
    const m = await metadataRig("edit", true);
    m.edit();
    m.editContent("Unsaved value");
    const server = defined(m.request.getMockImplementation(), "server");
    m.request.mockImplementation(async (...args) => {
      if (args[1] === "PUT") throw new HttpError(status, "refused");
      return server(...args);
    });
    await m.host.save();
    const next = await m.recreate();
    await next.restoreRecovery();
    expect(next.name).toBe("Unsaved");
    expect(next.state.reloadRequired()).toBe(true);
    expect(
      status === 401 || status === 403
        ? next.canRecheckAccess()
        : next.canCheckSave(),
    ).toBe(true);
    // The check can unblock Save in place, so the toolbar does not ask for a reload.
    expect(next.saveStatus).toBe("Metadata.SavingBlocked");
    const editor = next.editor.nativeElement;
    await next.checkSaveStatus();
    expect(next.editor.nativeElement).toBe(editor);
    expect(next.state.reloadRequired()).toBe(false);
    expect(next.name).toBe("Unsaved");
    m.request.mockImplementation(server);
    await next.save();
    // Vitest types a matcher as `any`, so the spec holds it as `unknown` before placing it in an object.
    const body: unknown = expect.objectContaining({
      "schema:name": "Unsaved",
      Value: { "@value": "Unsaved value" },
    });
    expect(lastWrite(m)).toEqual({ body, etag: '"revision"' });
    next.ngOnDestroy();
  });

it("asks for a reload when the template changed under an unconfirmed save", async () => {
  const m = await metadataRig("edit", true);
  m.edit();
  const server = defined(m.request.getMockImplementation(), "server");
  m.request.mockImplementation(async (...args) => {
    if (args[1] === "PUT") throw new HttpError(0, "refused");
    return server(...args);
  });
  await m.host.save();
  m.request.mockImplementation(async (...args) =>
    args[0] === "/templates/template"
      ? { data: { "@id": "template", "schema:name": "Changed study" }, etag: '"revision"' }
      : server(...args),
  );
  const next = await m.recreate();
  await next.restoreRecovery();
  expect(next.state.reloadRequired()).toBe(true);
  expect(next.canCheckSave()).toBe(true);
  // Whatever the check finds, a changed template leaves a reload the only way forward.
  expect(next.saveStatus).toBe("Metadata.ReloadRequired");
  next.ngOnDestroy();
});

it("journals a create before dispatch and blocks duplicate creation after reload", async () => {
  const m = await metadataRig("create", true);
  m.edit();
  const server = defined(m.request.getMockImplementation(), "server");
  const create = deferredCall<{ data: CeeJsonObject; etag: string | null }>("create");
  m.request.mockImplementation((...args) =>
    args[1] === "PUT"
      ? create.answer()
      : server(...args),
  );
  const save = m.host.save();
  m.host.changed();
  m.host.beforeUnload(document.createEvent("BeforeUnloadEvent"));
  const next = await m.recreate();
  expect(next.recoveryDraft()?.uncertainCreation).toBe(true);
  // The journal written before dispatch already names the identity the create was sent under, so
  // the restored page can look that identity up.
  const sent = defined(m.request.mock.calls.find((call) => call[1] === "PUT"), "create");
  const id = jsonObject(sent[2], "created instance")["@id"];
  expect(id).toMatch(
    /^https:\/\/repo\.example\/template-instances\/[0-9a-f-]{36}$/,
  );
  expect(next.recoveryDraft()?.creation?.id).toBe(id);
  await next.restoreRecovery();
  expect(next.canCheckSave()).toBe(true);
  await next.save();
  expect(next.name).toBe("Unsaved");
  expect(next.state.uncertainCreation()).toBe(true);
  expect(
    m.request.mock.calls.filter((call) => call[1] === "PUT"),
  ).toHaveLength(1);
  expect(next.recoveryDraft()).toBeNull();
  create.resolve({ data: { "@id": "created" }, etag: '"new"' });
  await save;
  next.ngOnDestroy();
});

it("does not discard the journal for an uncertain creation", async () => {
  const m = await metadataRig("create", true);
  m.edit();
  m.request.mockRejectedValueOnce(new HttpError(503, "unavailable"));
  await m.host.save();
  const next = await m.recreate();
  const draft = next.recoveryDraft();
  expect(draft?.uncertainCreation).toBe(true);
  await next.discardRecovery();
  expect(next.recoveryDraft()).toBe(draft);
  expect(m.confirm).not.toHaveBeenCalled();
  next.ngOnDestroy();
});

it("keeps an uncertain create's journal when its input is discarded on leaving", async () => {
  const m = await metadataRig("create", true);
  m.edit();
  m.request.mockRejectedValueOnce(new HttpError(0, "No reply"));
  await m.host.save();
  const sent = defined(m.request.mock.calls.find((call) => call[1] === "PUT"), "create");
  const id = jsonObject(sent[2], "created instance")["@id"];
  // The person discards the unsaved form and leaves. The create may have committed all the same,
  // so a return to the same create page must not mint another identity and send it again.
  expect(await m.host.mayLeave()).toBe(true);
  expect(m.confirm).toHaveBeenCalled();
  const next = await m.recreate();
  expect(next.recoveryDraft()?.uncertainCreation).toBe(true);
  expect(next.recoveryDraft()?.creation?.id).toBe(id);
  m.request.mockClear();
  await next.save();
  await next.restoreRecovery();
  expect(next.state.uncertainCreation()).toBe(true);
  await next.save();
  expect(m.request.mock.calls.filter((call) => call[1] === "PUT")).toEqual([]);
  next.ngOnDestroy();
});

it("scopes recovery data by deployment, account, destination and artifact", async () => {
  const m = await metadataRig("create", true);
  m.edit();
  const scope = metadataDraftScope(
    "https://resource.example",
    "owner",
    "create",
    "template",
    "home",
  );
  const value = defined(new MetadataDraftStore(scope, sessionStorage).read(), "stored draft");
  expect(value.name).toBe("Unsaved");
  for (const other of [
    metadataDraftScope(
      "https://other.example",
      "owner",
      "create",
      "template",
      "home",
    ),
    metadataDraftScope(
      "https://resource.example",
      "someone-else",
      "create",
      "template",
      "home",
    ),
    metadataDraftScope(
      "https://resource.example",
      "owner",
      "create",
      "template",
      "elsewhere",
    ),
    metadataDraftScope(
      "https://resource.example",
      "owner",
      "edit",
      "instance",
      "home",
    ),
  ]) {
    expect(new MetadataDraftStore(other, sessionStorage).read()).toBeNull();
    expect(() => readMetadataDraft(JSON.stringify(value), other)).toThrow();
  }
  m.host.ngOnDestroy();
});

it("reports failed storage without discarding live input", async () => {
  const m = await metadataRig("edit", true);
  vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
    throw new Error("Quota exceeded");
  });
  m.edit();
  expect(m.host.draftStorageError()).toBe(true);
  expect(m.host.name).toBe("Unsaved");
  m.host.ngOnDestroy();
});

it("restoration failure retains both current input and the offered recovery copy", async () => {
  const m = await metadataRig("edit", true);
  m.edit();
  const next = await m.recreate();
  const draft = defined(next.recoveryDraft(), "recovery draft");
  // A damaged copy holds a value its type forbids, so it is written past the type.
  Reflect.set(draft.draft, "state", "{damaged");
  Reflect.set(draft.draft, "drafts", null);
  const editor = next.editor.nativeElement;
  await next.restoreRecovery();
  expect(next.editor.nativeElement).toBe(editor);
  expect(editor.parentElement).toBe(next.editorHost.nativeElement);
  expect(next.name).toBe("Original");
  expect(next.recoveryDraft()).toBe(draft);
  next.ngOnDestroy();
});

it("can recheck a restored draft after permission is granted again", async () => {
  const m = await metadataRig("edit", true);
  m.editContent("Retained field value");
  m.edit();
  m.access(false);
  const next = await m.recreate();
  await next.restoreRecovery();
  expect(next.canRecheckAccess()).toBe(true);
  expect(next.editor.nativeElement.config.readOnlyMode).toBe(true);
  const previous = next.editor.nativeElement;
  m.access(true);
  await next.checkSaveStatus();
  expect(next.state.reloadRequired()).toBe(false);
  expect(next.editor.nativeElement.config.readOnlyMode).toBe(false);
  expect(next.editor.nativeElement).not.toBe(previous);
  expect(next.editor.nativeElement.currentMetadata.Value).toEqual({
    "@value": "Retained field value",
  });
  expect(previous.parentElement).toBeNull();
  m.setValue(next.editor.nativeElement, "Edited after access returned");
  expect(next.name).toBe("Unsaved");
  await next.save();
  expect(lastWrite(m).body["schema:name"]).toBe("Unsaved");
  expect(lastWrite(m).body.Value).toEqual({
    "@value": "Edited after access returned",
  });
  expect(lastWrite(m).etag).toBe('"revision"');
  next.ngOnDestroy();
});

it("retains work before sign-in and refuses the redirect when browser storage fails", async () => {
  const m = await metadataRig("edit", true);
  m.edit();
  m.host.signInAgain();
  expect(m.signIn).toHaveBeenCalledOnce();
  const scope = metadataDraftScope(
    "https://resource.example",
    "owner",
    "edit",
    "instance",
    "home",
  );
  expect(new MetadataDraftStore(scope, sessionStorage).read()?.name).toBe(
    "Unsaved",
  );
  m.signIn.mockClear();
  vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
    throw new Error("Full");
  });
  m.host.signInAgain();
  expect(m.signIn).not.toHaveBeenCalled();
  expect(m.host.draftStorageError()).toBe(true);
  expect(m.host.name).toBe("Unsaved");
  m.host.ngOnDestroy();
});

it("rejects recovery evidence that names another artifact inside the correct scope", async () => {
  const m = await metadataRig("edit", true);
  m.edit();
  const scope = metadataDraftScope(
    "https://resource.example",
    "owner",
    "edit",
    "instance",
    "home",
  );
  const value = defined(new MetadataDraftStore(scope, sessionStorage).read(), "stored draft");
  const altered = {
    ...value,
    saved: { ...value.saved, "@id": "another-instance" },
  };
  expect(() => readMetadataDraft(JSON.stringify(altered), scope)).toThrow();
  m.host.ngOnDestroy();
});

for (const status of [401, 403])
  it(`restores a definitively refused create after fresh folder access (${status})`, async () => {
    const m = await metadataRig("create", true);
    m.edit();
    m.editContent("Unsaved value");
    m.request.mockRejectedValueOnce(new HttpError(status, "Refused"));
    await m.host.save();
    expect(m.host.canSignInAgain).toBe(true);
    const next = await m.recreate();
    await next.restoreRecovery();
    expect(next.name).toBe("Unsaved");
    expect(next.state.reloadRequired()).toBe(false);
    m.request.mockClear();
    await next.save();
    expect(
      m.request.mock.calls.filter((call) => call[1] === "PUT"),
    ).toHaveLength(1);
    expect(lastWrite(m).body).toEqual(
      expect.objectContaining({
        "schema:name": "Unsaved",
        Value: { "@value": "Unsaved value" },
      }),
    );
    next.ngOnDestroy();
  });

it("does not restore while a fresh opening read is still in progress", async () => {
  const m = await metadataRig("edit", true);
  m.edit();
  const next = await m.recreate();
  const editor = next.editor.nativeElement;
  next.loading.set(true);
  await next.restoreRecovery();
  expect(next.editor.nativeElement).toBe(editor);
  expect(next.name).toBe("Original");
  expect(next.recoveryDraft()?.name).toBe("Unsaved");
  next.loading.set(false);
  await next.restoreRecovery();
  expect(next.name).toBe("Unsaved");
  next.ngOnDestroy();
});

for (const failure of [
  "profile",
  "configuration",
  "component",
  "artifact",
  "permission",
  "template",
])
  it(`retains work while retrying a failed ${failure} opening`, async () => {
    const m = await metadataRig("edit", true);
    m.edit();
    let failed = true;
    const request = defined(m.request.getMockImplementation(), "server");
    if (failure === "profile")
      vi.spyOn(TestBed.inject(Backend), "init").mockImplementation(async () => {
        if (failed) throw new Error("Profile unavailable");
        return true;
      });
    else if (failure === "configuration")
      vi.stubGlobal(
        "fetch",
        vi.fn(async () => new Response("{}", { status: failed ? 503 : 200 })),
      );
    else if (failure === "component")
      vi.mocked(m.loader.load).mockImplementation(async () => {
        if (failed) throw new Error("Component unavailable");
      });
    else
      m.request.mockImplementation(async (...args) => {
        const path =
          failure === "artifact"
            ? "/template-instances/instance"
            : failure === "permission"
              ? "/template-instances/instance/report"
              : "/templates/template";
        if (failed && args[0] === path) throw new HttpError(503, "Unavailable");
        return request(...args);
      });
    const next = await m.recreate();
    expect(next.state.loadFailed()).toBe(true);
    expect(next.recoveryDraft()?.name).toBe("Unsaved");
    if (failure === "profile" || failure === "configuration")
      expect(next.recoveryReady).toBe(false);
    failed = false;
    await next.reload();
    expect(next.state.loadFailed()).toBe(false);
    expect(next.recoveryDraft()?.name).toBe("Unsaved");
    await next.restoreRecovery();
    expect(next.name).toBe("Unsaved");
    expect(next.dirty()).toBe(true);
    expect(
      m.request.mock.calls.every((call) => !call[1] || call[1] === "GET"),
    ).toBe(true);
    next.ngOnDestroy();
  });

for (const severity of ["errors", "warnings"] as const)
  it(`restores ${severity} against the rejected draft and clears them only on editing`, async () => {
    const m = await metadataRig("edit", true);
    m.edit();
    const server = defined(m.request.getMockImplementation(), "server");
    m.request.mockImplementation(async (...args) => {
      if (args[1] === "PUT")
        throw new HttpError(400, "Rejected", undefined, {
          [severity]: [
            { location: "/schema:name", message: "Review the name" },
          ],
        });
      return server(...args);
    });
    await m.host.save();
    const next = await m.recreate();
    await next.restoreRecovery();
    expect(next.state.quality()?.problems).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          origin: "server",
          message: "Review the name",
        }),
      ]),
    );
    expect(next.validationErrors.length).toBe(severity === "errors" ? 1 : 0);
    next.name = "Corrected";
    next.changed();
    expect(
      next.state.quality()?.problems.filter((p) => p.origin === "server"),
    ).toEqual([]);
    next.ngOnDestroy();
  });

const createScope = metadataDraftScope(
  "https://resource.example",
  "owner",
  "create",
  "template",
  "home",
);
const journal = () =>
  new MetadataDraftStore(createScope, sessionStorage).read();

it("captures each edit once and journals one immediately restorable template", async () => {
  const m = await metadataRig("create", true);
  m.captures.mockClear();
  m.editContent("First");
  m.host.validated();
  expect(m.captures).toHaveBeenCalledTimes(1);
  const record = defined(journal(), "draft after input");
  expect(record.template).toBeUndefined();
  expect(draftTemplate(record)?.["@id"]).toBe("template");
  m.editContent("Second");
  expect(m.captures).toHaveBeenCalledTimes(2);
  const next = await m.recreate();
  await next.restoreRecovery();
  expect(next.editor.nativeElement.currentMetadata).toMatchObject({ Value: { "@value": "Second" } });
  next.ngOnDestroy();
});

it("does not send an unjournaled create and recovers the retry after a lost reply", async () => {
  const m = await metadataCreateRig();
  m.edit();
  const previous = journal();
  const storage = vi.spyOn(Storage.prototype, "setItem").mockImplementationOnce(() => {
    throw new DOMException("Full", "QuotaExceededError");
  });
  await m.host.save();
  expect(m.creates()).toHaveLength(0);
  expect(m.host.error()).toContain("not sent");
  expect(m.host.dirty()).toBe(true);
  expect(m.host.state.uncertainCreation()).toBe(false);
  expect(journal()).toEqual(previous);
  storage.mockRestore();
  await m.host.save();
  expect(m.creates()).toHaveLength(1);
  const next = await m.recreate();
  await next.restoreRecovery();
  await next.save();
  expect(m.creates()).toHaveLength(1);
  expect(next.canCheckSave()).toBe(true);
  expect(journal()?.creation?.id).toBe([...m.identities()][0]);
  await next.checkSaveStatus();
  expect(next.state.uncertainCreation()).toBe(false);
  next.ngOnDestroy();
});

it("journals a create's identity before dispatch and adopts the created instance after recreation", async () => {
  const m = await metadataCreateRig();
  m.edit();
  await m.host.save();
  const id = defined([...m.identities()][0], "minted identity");
  expect(journal()?.creation?.id).toBe(id);
  expect(journal()?.uncertainCreation).toBe(true);
  const next = await m.recreate();
  // Discarding is refused until the outcome is known, and asks nothing.
  await next.discardRecovery();
  expect(m.confirm).not.toHaveBeenCalled();
  expect(next.recoveryDraft()?.creation?.id).toBe(id);
  expect(next.error()).toBe(
    "It is not yet known whether this record was created, so its draft cannot be discarded. Restore the draft and use Check save status.",
  );
  await next.restoreRecovery();
  expect(next.name).toBe("Unsaved");
  expect(next.state.uncertainCreation()).toBe(true);
  expect(next.canCheckSave()).toBe(true);
  expect(next.error()).toBe(
    "Your draft has been restored. Saving stays blocked until Check save status shows whether the record was created.",
  );
  const calls = m.request.mock.calls.length;
  await next.save();
  expect(m.request).toHaveBeenCalledTimes(calls);
  await next.checkSaveStatus();
  expect(next.state.uncertainCreation()).toBe(false);
  expect(next.state.reloadRequired()).toBe(false);
  expect(next.canCheckSave()).toBe(false);
  expect(next.dirty()).toBe(false);
  const uuid = defined(id.split("/").at(-1), "instance key");
  expect(
    vi.mocked(TestBed.inject(Router).navigateByUrl).mock.lastCall?.[0],
  ).toMatch(new RegExp(`^/instances/edit/${uuid}\\?`));
  // The journal has moved to the edit address, without the create's identity.
  expect(journal()).toBeNull();
  expect(m.creates()).toHaveLength(1);
  next.ngOnDestroy();
});

it("keeps the identity across reloads after a check finds nothing, and Save sends it again", async () => {
  const m = await metadataCreateRig();
  m.edit();
  m.world.commit = false;
  await m.host.save();
  await m.host.checkSaveStatus();
  expect(m.host.state.uncertainCreation()).toBe(false);
  // Nothing is left to save, but the identity stays: the first request may still commit.
  m.host.name = "Study metadata";
  m.host.changed();
  expect(m.host.dirty()).toBe(false);
  expect(journal()?.creation?.id).toBe([...m.identities()][0]);
  const next = await m.recreate();
  await next.restoreRecovery();
  expect(next.state.reloadRequired()).toBe(false);
  expect(next.canCheckSave()).toBe(false);
  m.world.commit = true;
  m.world.lost = false;
  await next.save();
  expect(m.creates()).toHaveLength(2);
  expect(m.identities().size).toBe(1);
  next.ngOnDestroy();
});

it("retains an unknown create through Sign in again after the check is refused for the session", async () => {
  const m = await metadataCreateRig();
  m.edit();
  await m.host.save();
  m.world.lookup = 401;
  await m.host.checkSaveStatus();
  expect(m.host.canSignInAgain).toBe(true);
  m.host.signInAgain();
  expect(m.signIn).toHaveBeenCalledOnce();
  expect(journal()?.uncertainCreation).toBe(true);
  m.world.lookup = null;
  const next = await m.recreate();
  await next.restoreRecovery();
  expect(next.canCheckSave()).toBe(true);
  expect(next.canSignInAgain).toBe(false);
  await next.checkSaveStatus();
  expect(next.state.uncertainCreation()).toBe(false);
  expect(m.identities().size).toBe(1);
  next.ngOnDestroy();
});

it("retains an unconfirmed update through Sign in again after the check is refused for the session", async () => {
  const m = await metadataRig("edit", true);
  m.edit();
  m.request.mockRejectedValueOnce(new HttpError(0, "No reply"));
  await m.host.save();
  expect(m.host.canCheckSave()).toBe(true);
  expect(m.host.canSignInAgain).toBe(false);
  m.request.mockRejectedValueOnce(new HttpError(401, "Session expired"));
  await m.host.checkSaveStatus();
  expect(m.host.canSignInAgain).toBe(true);
  expect(m.host.canCheckSave()).toBe(true);
  m.host.signInAgain();
  expect(m.signIn).toHaveBeenCalledOnce();
  const scope = metadataDraftScope(
    "https://resource.example",
    "owner",
    "edit",
    "instance",
    "home",
  );
  expect(new MetadataDraftStore(scope, sessionStorage).read()?.pending?.purpose).toBe("save");
  // A check the server answers withdraws the offer.
  await m.host.checkSaveStatus();
  expect(m.host.canCheckSave()).toBe(false);
  expect(m.host.canSignInAgain).toBe(false);
  m.host.ngOnDestroy();
});

// A draft restored while its opening failed cannot know whether it may be saved, so CEE shows it
// read-only. The check of the create's outcome reads that permission, and lifts the read-only mode.
for (const committed of [true, false])
  it(`makes a create restored after a failed opening editable once the check settles it (${committed ? "created" : "not created"})`, async () => {
    const m = await metadataCreateRig();
    m.edit();
    m.world.commit = committed;
    await m.host.save();
    expect(m.host.state.uncertainCreation()).toBe(true);
    const request = defined(m.request.getMockImplementation(), "server");
    let failed = true;
    m.request.mockImplementation(async (...args) => {
      if (failed && args[0] === "/templates/template")
        throw new HttpError(503, "Unavailable");
      return request(...args);
    });
    const next = await m.recreate();
    expect(next.state.loadFailed()).toBe(true);
    failed = false;
    await next.restoreRecovery();
    expect(next.writable()).toBe(false);
    expect(next.editor.nativeElement.config?.readOnlyMode).toBe(true);
    await next.checkSaveStatus();
    expect(next.state.uncertainCreation()).toBe(false);
    expect(next.writable()).toBe(true);
    expect(next.editor.nativeElement.config?.readOnlyMode).toBe(false);
    expect(next.state.reloadRequired()).toBe(false);
    expect(next.name).toBe("Unsaved");
    expect(next.error()).toBe(
      committed ? "" : "The record was not created. Your edits remain in the editor. Save to create it.",
    );
    next.ngOnDestroy();
  });

it("keeps today's guard for a journal written before creates carried an identity", async () => {
  const m = await metadataRig("create", true);
  m.edit();
  const legacy = { ...defined(journal(), "journal"), reloadRequired: true, uncertainCreation: true };
  delete legacy.creation;
  new MetadataDraftStore(createScope, sessionStorage).write(legacy);
  const next = await m.recreate();
  await next.discardRecovery();
  expect(next.recoveryDraft()).not.toBeNull();
  expect(next.error()).toBe(
    "The create outcome is still unknown. Keep this page open and check Workspace for the created record before starting another create.",
  );
  await next.restoreRecovery();
  expect(next.state.uncertainCreation()).toBe(true);
  expect(next.state.reloadRequired()).toBe(true);
  expect(next.canCheckSave()).toBe(false);
  expect(next.canSignInAgain).toBe(false);
  expect(next.error()).toBe(
    "Your draft has been restored. Saving remains blocked until access, the current revision and any unfinished save are resolved.",
  );
  m.request.mockClear();
  await next.save();
  await next.checkSaveStatus();
  await next.reload();
  expect(m.request).not.toHaveBeenCalled();
  next.ngOnDestroy();
});

it("refuses a journal whose create identity is malformed or belongs elsewhere", async () => {
  const m = await metadataCreateRig();
  m.edit();
  await m.host.save();
  const value = defined(journal(), "journal");
  const creation = defined(value.creation, "journaled creation");
  const attempt = defined(creation.attempt, "journaled attempt");
  const id = creation.id;
  const editScope = metadataDraftScope(
    "https://resource.example",
    "owner",
    "edit",
    "template",
    "",
  );
  for (const altered of [
    { ...value, creation: { ...creation, id: "instance" } },
    {
      ...value,
      creation: {
        ...creation,
        id: id.replace("template-instances", "templates"),
      },
    },
    {
      ...value,
      creation: {
        ...creation,
        attempt: {
          ...attempt,
          submitted: { ...attempt.submitted, "@id": "other" },
        },
      },
    },
    { ...value, creation: { id } },
    {
      ...value,
      creation: {
        ...creation,
        attempt: { ...attempt, typedName: 12 },
      },
    },
  ])
    expect(() =>
      readMetadataDraft(JSON.stringify(altered), createScope),
    ).toThrow();
  // Only a create page mints an identity.
  expect(() =>
    readMetadataDraft(
      JSON.stringify({
        ...value,
        scope: editScope,
        saved: { "@id": "template" },
      }),
      editScope,
    ),
  ).toThrow();
  expect(readMetadataDraft(JSON.stringify(value), createScope)).toEqual(value);
  const legacy = { ...value };
  delete legacy.creation;
  expect(
    readMetadataDraft(JSON.stringify(legacy), createScope).creation,
  ).toBeUndefined();
  m.host.ngOnDestroy();
});
