import { TestBed } from "@angular/core/testing";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Backend, HttpError } from "./backend.service";
import { Resource } from "./resource";
import { ResourceDialog } from "./resource-dialog";
import { useDeploymentApi, useDeploymentDomain } from "./resource-address";
import { defined } from "../testing/defined";
import { jsonObject } from "../testing/json-object";
import { text } from "../testing/text";

/**
 * Create Draft on a published value constraint. Workspace mints the successor's identity before the
 * first attempt and sends it as `draftId`, as it does for fields, elements and templates. A lost reply
 * is then settled by reading that identity, and a repeat can never create a second successor. The
 * server here holds at most the one draft an identity names, and answers a second create under an
 * identity it already holds as occupied.
 */
const API = "https://resource.metadatacenter.org";
const SOURCE_UUID = "10000000-0000-4000-8000-000000000001";
const HOME_UUID = "00000000-0000-4000-8000-000000000001";
const source: Resource = {
  "@id": `https://repo.metadatacenter.org/value-constraints/${SOURCE_UUID}`,
  resourceType: "value-constraint",
  "schema:name": "Specimen identifier",
  "schema:description": "Study specimen codes begin with SP-.",
  "pav:version": "1.2.2",
  "bibo:status": "bibo:published",
  currentUserPermissions: {
    owner: true,
    role: "manager",
    capabilities: ["readResource", "updateResource", "copyFromResource"],
    availableActions: ["publish", "createDraft"],
  },
};
const home: Resource = {
  "@id": `https://repo.metadatacenter.org/folders/${HOME_UUID}`,
  resourceType: "folder",
  "schema:name": "Lab Study",
  currentUserPermissions: { capabilities: ["readResource", "createInFolder", "copyIntoFolder"] },
};
const mintedDraft = /^https:\/\/repo\.metadatacenter\.org\/value-constraints\/[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
/** A matcher for a successor identity Workspace minted, held as `unknown` because Vitest types it `any`. */
const anyMintedDraft = (): unknown => expect.stringMatching(mintedDraft);
const DRAFT_COMMAND = "/command/create-draft-artifact";
const uuidOf = (id: unknown) => defined(text(id, "identity").split("/").at(-1), "identity key");

function rig() {
  useDeploymentApi(API);
  const world: {
    stored: Record<string, unknown> | null;
    lost: boolean;
    commit: boolean;
    occupied: number;
    refusal: HttpError | null;
    lookup: number | null;
  } = { stored: null, lost: false, commit: true, occupied: 409, refusal: null, lookup: null };
  const request = vi.fn(async (path: string, method = "GET", body?: unknown) => {
    if (path === DRAFT_COMMAND && method === "POST") {
      if (world.refusal) throw world.refusal;
      const command = jsonObject(body, "draft command");
      if (world.stored && world.stored["@id"] === command["draftId"])
        throw new HttpError(world.occupied, "The identity is already in use");
      const draft = {
        "@id": command["draftId"] ?? `https://repo.metadatacenter.org/value-constraints/${crypto.randomUUID()}`,
        resourceType: "value-constraint",
        "pav:previousVersion": source["@id"],
        "pav:version": command["newVersion"],
        "bibo:status": "bibo:draft",
      };
      if (world.commit) world.stored = draft;
      if (world.lost) throw new HttpError(0, "No reply");
      return { data: draft };
    }
    // The folder is addressed by its UUID on the deployment's base, and in full while that is unknown.
    const folder = /^\/folders\/([^/?]+)(\/contents)?/.exec(path);
    if (folder && [HOME_UUID, encodeURIComponent(home["@id"])].includes(defined(folder[1], "folder key")))
      return { data: folder[2] ? { resources: [], totalCount: 0, pathInfo: [home] } : home };
    if (world.lookup) throw new HttpError(world.lookup, "Refused");
    if (world.stored && path === `/value-constraints/${uuidOf(world.stored["@id"])}`)
      return { data: structuredClone(world.stored) };
    throw new HttpError(404, "Not found");
  });
  TestBed.configureTestingModule({
    providers: [
      {
        provide: Backend,
        useValue: {
          path: Backend.prototype.path,
          request,
          snapshot: vi.fn(),
          report: vi.fn(),
          config: { resourceRestAPI: API },
          userId: "owner-1",
        },
      },
    ],
  });
  const open = async () => {
    const dialog = TestBed.runInInjectionContext(() => new ResourceDialog());
    dialog.action = "draft";
    dialog.resource = source;
    dialog.folder = home["@id"];
    await dialog.load();
    return dialog;
  };
  /** The body of every Create Draft command sent. */
  const commands = () =>
    request.mock.calls
      .filter(([path]) => path === DRAFT_COMMAND)
      .map(([, , body]) => jsonObject(body, "draft command"));
  const sent = () => commands().map((command) => command["draftId"]);
  const retained = () =>
    Object.keys(sessionStorage).map((key) =>
      jsonObject(JSON.parse(defined(sessionStorage.getItem(key), "retained entry")), "retained entry"),
    );
  return { request, world, open, commands, sent, retained };
}

describe("Create Draft of a value constraint", () => {
  afterEach(() => {
    useDeploymentDomain(null);
    sessionStorage.clear();
  });

  it("sends the successor under a value-constraint identity minted before the first attempt", async () => {
    const m = rig();
    const dialog = await m.open();
    expect(dialog.destinationAllowed).toBe(true);
    // A draft starts at the next patch of the published version.
    expect(dialog.version).toEqual([1, 2, 3]);
    const saved = vi.fn();
    dialog.saved.subscribe(saved);
    await dialog.submit();
    expect(m.request).toHaveBeenCalledWith(DRAFT_COMMAND, "POST", {
      "@id": `value-constraints/${SOURCE_UUID}`,
      newVersion: "1.2.3",
      folderId: `folders/${HOME_UUID}`,
      propagateSharing: true,
      newFolderName: null,
      draftId: anyMintedDraft(),
    });
    expect(saved).toHaveBeenCalledOnce();
    expect(dialog.error()).toBe("");
    expect(dialog.reloadRequired()).toBe(false);
    expect(m.world.stored?.["@id"]).toBe(m.sent()[0]);
    // The outcome is known, so nothing is kept for a later dialog to settle.
    expect(sessionStorage.length).toBe(0);
    dialog.ngOnDestroy();
  });

  it("settles a lost reply by reading the minted identity, without sending the draft again", async () => {
    const m = rig();
    m.world.lost = true;
    const dialog = await m.open();
    const saved = vi.fn();
    dialog.saved.subscribe(saved);
    await dialog.submit();
    expect(dialog.inspectionRequired()).toBe(true);
    expect(dialog.reloadRequired()).toBe(true);
    expect(dialog.settles).toBe(true);
    expect(m.retained()).toEqual([expect.objectContaining({ id: m.sent()[0], uncertain: true })]);
    // OK is withheld while the outcome is unknown.
    await dialog.submit();
    expect(m.sent()).toHaveLength(1);
    await dialog.settle();
    expect(m.request).toHaveBeenCalledWith(`/value-constraints/${uuidOf(m.sent()[0])}`);
    expect(saved).toHaveBeenCalledOnce();
    expect(m.sent()).toHaveLength(1);
    expect(sessionStorage.length).toBe(0);
    dialog.ngOnDestroy();
  });

  it("offers a draft that did not happen again, under the same identity and version", async () => {
    const m = rig();
    m.world.lost = true;
    m.world.commit = false;
    const dialog = await m.open();
    dialog.version = [2, 0, 0];
    await dialog.submit();
    await dialog.settle();
    expect(dialog.inspectionRequired()).toBe(false);
    expect(dialog.reloadRequired()).toBe(false);
    expect(dialog.version).toEqual([2, 0, 0]);
    m.world.lost = false;
    m.world.commit = true;
    const saved = vi.fn();
    dialog.saved.subscribe(saved);
    await dialog.submit();
    expect(saved).toHaveBeenCalledOnce();
    expect(m.commands().map((command) => command["newVersion"])).toEqual(["2.0.0", "2.0.0"]);
    expect(new Set(m.sent()).size).toBe(1);
    expect(m.sent()[0]).toMatch(mintedDraft);
    dialog.ngOnDestroy();
  });

  for (const status of [409, 412, 428])
    it(`checks an occupied identity (${status}) again rather than reporting a failure`, async () => {
      const m = rig();
      m.world.lost = true;
      m.world.commit = false;
      const dialog = await m.open();
      await dialog.submit();
      await dialog.settle();
      // The first attempt commits after the lookup found nothing, so the repeat finds its identity taken.
      m.world.stored = {
        "@id": m.sent()[0],
        resourceType: "value-constraint",
        "pav:previousVersion": source["@id"],
        "pav:version": "1.2.3",
        "bibo:status": "bibo:draft",
      };
      m.world.occupied = status;
      m.world.lost = false;
      await dialog.submit();
      expect(dialog.error()).toBe("");
      expect(dialog.inspectionRequired()).toBe(true);
      expect(dialog.settles).toBe(true);
      const saved = vi.fn();
      dialog.saved.subscribe(saved);
      await dialog.settle();
      expect(saved).toHaveBeenCalledOnce();
      expect(m.sent()).toHaveLength(2);
      expect(new Set(m.sent()).size).toBe(1);
      dialog.ngOnDestroy();
    });

  it("leaves an identity holding a draft of another value constraint unresolved", async () => {
    const m = rig();
    m.world.lost = true;
    m.world.commit = false;
    const dialog = await m.open();
    await dialog.submit();
    m.world.stored = {
      "@id": m.sent()[0],
      resourceType: "value-constraint",
      "pav:previousVersion": "https://repo.metadatacenter.org/value-constraints/10000000-0000-4000-8000-000000000002",
    };
    await dialog.settle();
    expect(dialog.inspectionRequired()).toBe(true);
    expect(dialog.error()).toBe("The server returned incomplete or mismatched resource details. Please retry.");
    dialog.ngOnDestroy();
  });

  it("takes up a draft still unanswered when the page reloaded, with its identity", async () => {
    const m = rig();
    m.world.commit = false;
    const first = await m.open();
    const server = defined(m.request.getMockImplementation(), "server");
    m.request.mockImplementation((path, method, body) =>
      path === DRAFT_COMMAND ? new Promise(() => {}) : server(path, method, body),
    );
    first.version = [1, 3, 0];
    void first.submit();
    // A reload destroys the dialog while its request has had no answer.
    first.ngOnDestroy();
    m.request.mockImplementation(server);
    const next = await m.open();
    expect(next.inspectionRequired()).toBe(true);
    expect(next.settles).toBe(true);
    expect(next.version).toEqual([1, 3, 0]);
    await next.settle();
    expect(next.inspectionRequired()).toBe(false);
    m.world.commit = true;
    await next.submit();
    expect(m.sent()).toHaveLength(2);
    expect(new Set(m.sent()).size).toBe(1);
    expect(m.world.stored?.["@id"]).toBe(m.sent()[0]);
    next.ngOnDestroy();
  });

  for (const reason of ["definitionWritesDisabled", "compositionDisabled"])
    it(`treats a 403 under ${reason} as a plain refusal that needs no Retry`, async () => {
      const m = rig();
      const message = reason === "compositionDisabled" ? "Composition is disabled" : "Definition writes are disabled";
      m.world.refusal = new HttpError(403, message, "valueConstraintNotCreated", undefined, false, {}, reason);
      const dialog = await m.open();
      await dialog.submit();
      expect(dialog.error()).toBe(message);
      expect(dialog.reloadRequired()).toBe(false);
      expect(dialog.inspectionRequired()).toBe(false);
      expect(dialog.settles).toBe(false);
      expect(m.retained()).toEqual([expect.objectContaining({ id: m.sent()[0], uncertain: false })]);
      // Once the deployment allows it, OK sends the same draft under the same identity.
      m.world.refusal = null;
      const saved = vi.fn();
      dialog.saved.subscribe(saved);
      await dialog.submit();
      expect(saved).toHaveBeenCalledOnce();
      expect(m.sent()).toHaveLength(2);
      expect(new Set(m.sent()).size).toBe(1);
      expect(sessionStorage.length).toBe(0);
      dialog.ngOnDestroy();
    });

  it("discards the identity after the owner-only refusal and mints a new one for the next attempt", async () => {
    const m = rig();
    m.world.refusal = new HttpError(403, "Request failed (403).", "versioningOnlyByOwner");
    const dialog = await m.open();
    await dialog.submit();
    expect(dialog.error()).toBe("Only the owner of this artifact can create a draft of it.");
    expect(dialog.reloadRequired()).toBe(false);
    expect(m.retained()).toEqual([]);
    m.world.refusal = null;
    await dialog.submit();
    expect(m.sent()).toHaveLength(2);
    expect(m.sent()[1]).toMatch(mintedDraft);
    expect(m.sent()[1]).not.toBe(m.sent()[0]);
    dialog.ngOnDestroy();
  });

  it("leaves the identity to the server while the deployment's base is unknown, as before", async () => {
    const m = rig();
    useDeploymentApi("https://api.example");
    const dialog = await m.open();
    const saved = vi.fn();
    dialog.saved.subscribe(saved);
    await dialog.submit();
    const [command] = m.commands();
    expect(command).toEqual({
      "@id": source["@id"],
      newVersion: "1.2.3",
      folderId: home["@id"],
      propagateSharing: true,
      newFolderName: null,
    });
    expect(command).not.toHaveProperty("draftId");
    expect(saved).toHaveBeenCalledOnce();
    expect(sessionStorage.length).toBe(0);
    dialog.ngOnDestroy();
  });
});
