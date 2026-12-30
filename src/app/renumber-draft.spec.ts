import { TestBed } from "@angular/core/testing";
import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from "vitest";
import { Backend, HttpError } from "./backend.service";
import { Confirmation } from "./confirmation";
import type { Language } from "./i18n";
import { provideWorkspaceTranslations } from "./i18n";
import type { Resource, ResourceType } from "./resource";
import { previousVersions } from "./resource";
import { ResourceDialog } from "./resource-dialog";
import { useDeploymentDomain } from "./resource-address";
import type { Version } from "./version-picker";
import { actions } from "./workspace";

/**
 * Renumber Draft changes the version a draft carries. The server allows it to whoever may publish the
 * draft, takes any version above that of the version before it, and refuses a stale revision.
 */
const id = "https://repo.example/templates/10000000-0000-4000-8000-000000000001";
const address = "/templates/10000000-0000-4000-8000-000000000001/version";
const version = (key: string, number: string, status = "published"): Resource => ({
  "@id": key,
  resourceType: "template",
  "pav:version": number,
  "bibo:status": "bibo:" + status,
});
const draft = (number = "2.0.0", versions?: Resource[]): Resource => ({
  ...version(id, number, "draft"),
  "schema:name": "Study metadata",
  currentUserPermissions: { owner: true, capabilities: ["readResource"], availableActions: ["publish"] },
  ...(versions ? { versions } : {}),
});
/** A draft at `number` whose previous version is 1.0.0. */
const successor = (number = "2.0.0") =>
  draft(number, [version(id, number, "draft"), version("previous", "1.0.0"), version("first", "0.1.0")]);

type Reply = { data: unknown; etag: string | null };
let snapshot: Mock<(r: Resource, content?: boolean) => Promise<Reply>>;
let report: Mock<(r: Resource) => Promise<Reply>>;
let request: Mock<
  (path: string, method?: string, body?: unknown, etag?: string | null) => Promise<Reply>
>;

async function open(resource: Resource, language: Language = "en") {
  snapshot = vi.fn(async (r: Resource) => ({ data: r, etag: '"read"' }));
  report = vi.fn(async (r: Resource) => ({ data: r, etag: null }));
  request = vi.fn(async () => ({ data: resource, etag: '"written"' }));
  TestBed.configureTestingModule({
    providers: [
      ...provideWorkspaceTranslations(language),
      { provide: Backend, useValue: { path: Backend.prototype.path, snapshot, report, request } },
    ],
  });
  const dialog = TestBed.runInInjectionContext(() => new ResourceDialog());
  dialog.action = "renumber";
  dialog.resource = resource;
  dialog.folder = "home";
  await dialog.load();
  const saved = vi.fn();
  dialog.saved.subscribe(saved);
  return { dialog, saved };
}
const refusal = (status: number, code: string, reason?: string) =>
  new HttpError(status, "The server's own words", code, undefined, false, {}, reason);

beforeEach(() => useDeploymentDomain("example"));
// The deployment's base is module state that outlives a test.
afterEach(() => {
  useDeploymentDomain(null);
  sessionStorage.clear();
});

describe("The Renumber Draft action", () => {
  const i18n = { t: (key: string) => key };
  const offered = (r: Resource) => actions(r, i18n).find((a) => a.id === "renumber");

  it.each(["template", "element", "field", "value-constraint"] as ResourceType[])(
    "follows Publish on a %s draft the person may publish",
    (resourceType) => {
      const list = actions({ ...draft(), resourceType }, i18n);
      const at = list.findIndex((a) => a.id === "publish");
      expect(list[at + 1]).toEqual({
        id: "renumber",
        label: "ResourceActions.RenumberDraft",
        enabled: true,
      });
    },
  );
  it.each([
    ["a published artifact", { ...draft(), "bibo:status": "bibo:published" }],
    [
      "a draft the person may not publish, as when it has a successor or another owner",
      { ...draft(), currentUserPermissions: { capabilities: ["updateResource"], availableActions: [] } },
    ],
    ["an instance", { ...draft(), resourceType: "instance" as const }],
    ["a folder", { ...draft(), resourceType: "folder" as const }],
  ])("is not listed for %s", (_name, r) => {
    expect(offered(r)).toBeUndefined();
  });
  it("is listed disabled while a draft's permissions are not known", () => {
    expect(offered(version(id, "2.0.0", "draft"))?.enabled).toBe(false);
    expect(offered(version(id, "2.0.0"))).toBeUndefined();
  });
});

describe("The versions a draft can take", () => {
  it.each<[string, Version]>([
    ["higher", [3, 0, 0]],
    ["lower, and still above the version before it", [1, 1, 0]],
    ["the next patch after the version before it", [1, 0, 1]],
  ])("sends a version that is %s", async (_name, chosen) => {
    const { dialog, saved } = await open(successor());
    dialog.version = chosen;
    expect(dialog.versionError).toBe("");
    expect(dialog.sendable).toBe(true);
    await dialog.submit();
    expect(request).toHaveBeenCalledExactlyOnceWith(
      address,
      "PATCH",
      { newVersion: chosen.join(".") },
      '"read"',
    );
    expect(saved).toHaveBeenCalledExactlyOnceWith({ id, name: "Study metadata" });
  });
  it.each<[string, Version]>([
    ["the version before it", [1, 0, 0]],
    ["a version below that", [0, 9, 0]],
    ["0.0.1", [0, 0, 1]],
  ])("refuses %s", async (_name, chosen) => {
    const { dialog } = await open(successor());
    dialog.version = chosen;
    expect(dialog.versionError).toBe("Use a version later than 1.0.0.");
    await dialog.submit();
    expect(request).not.toHaveBeenCalled();
  });
  it("takes any version from 0.0.1 for a draft with no version before it", async () => {
    const { dialog } = await open(draft("1.0.0", [version(id, "1.0.0", "draft")]));
    for (const chosen of [[0, 0, 1], [0, 9, 0], [4, 0, 0]] as Version[]) {
      dialog.version = chosen;
      expect(dialog.versionError).toBe("");
    }
    dialog.version = [0, 0, 0];
    expect(dialog.versionError).toBe("Use version 0.0.1 or later.");
    await dialog.submit();
    expect(request).not.toHaveBeenCalled();
  });
  it("starts at the version the server holds, which it does not send again", async () => {
    const { dialog } = await open(successor());
    expect(dialog.version).toEqual([2, 0, 0]);
    expect(dialog.versionError).toBe("");
    expect(dialog.sendable).toBe(false);
    await dialog.submit();
    expect(request).not.toHaveBeenCalled();
    // The listing can be older than the draft.
    snapshot.mockResolvedValue({ data: successor("2.5.0"), etag: '"newer"' });
    const again = TestBed.runInInjectionContext(() => new ResourceDialog());
    Object.assign(again, { action: "renumber", resource: successor(), folder: "home" });
    await again.load();
    expect(again.version).toEqual([2, 5, 0]);
    expect(again.sendable).toBe(false);
    again.version = [2, 0, 0];
    expect(again.sendable).toBe(true);
  });
  it("renumbers a draft whose stored version cannot be read", async () => {
    const { dialog } = await open(draft("one"));
    expect(dialog.version).toEqual([0, 0, 1]);
    expect(dialog.sendable).toBe(true);
    await dialog.submit();
    expect(request.mock.calls[0]?.[2]).toEqual({ newVersion: "0.0.1" });
  });
  it("lists the versions before one, and none when the history does not include it", () => {
    expect(previousVersions(successor()).map((v) => v["pav:version"])).toEqual(["1.0.0", "0.1.0"]);
    expect(previousVersions(draft("2.0.0", [version("other", "1.0.0")]))).toEqual([]);
    expect(previousVersions(draft())).toEqual([]);
  });
});

describe("The Renumber Draft dialog", () => {
  it("reads the content revision, and says what it does", async () => {
    const { dialog } = await open(successor());
    expect(snapshot).toHaveBeenCalledExactlyOnceWith(expect.anything(), true, expect.any(AbortSignal));
    expect(dialog.heading).toBe("Renumber Draft");
    expect(dialog.headingIcon).toBe("edit");
    expect(dialog.submitLabel).toBe("ResourceActions.RenumberDraft");
  });
  it("sends nothing without a revision", async () => {
    const { dialog } = await open(successor());
    snapshot.mockResolvedValue({ data: successor(), etag: null });
    await dialog.load();
    dialog.version = [3, 0, 0];
    await dialog.submit();
    expect(request).not.toHaveBeenCalled();
    expect(dialog.error()).toContain("validator");
  });
  it("closes after a version change without asking", async () => {
    const { dialog } = await open(successor());
    const asked = vi.spyOn(TestBed.inject(Confirmation), "confirm").mockResolvedValue(false);
    const closed = vi.fn();
    dialog.closed.subscribe(closed);
    dialog.version = [3, 0, 0];
    await dialog.close();
    expect(closed).toHaveBeenCalledOnce();
    expect(asked).not.toHaveBeenCalled();
  });
  it("keeps no record in the browser, since a reload shows the draft's version", async () => {
    const { dialog } = await open(successor());
    dialog.version = [3, 0, 0];
    request.mockRejectedValueOnce(new HttpError(0, "No reply"));
    await dialog.submit();
    expect(sessionStorage.length).toBe(0);
  });
});

describe("A renumbering the server refuses", () => {
  it("rules out a version not above a predecessor the person cannot read, and every lower one", async () => {
    // The history leaves out the version the person cannot read.
    const { dialog, saved } = await open(draft("3.0.0", [version(id, "3.0.0", "draft"), version("first", "1.0.0")]));
    dialog.version = [1, 5, 0];
    request.mockRejectedValueOnce(refusal(400, "invalidInput", "versionNotAbovePredecessor"));
    await dialog.submit();
    const said = "Version 1.5.0 is not later than the published version before this draft. Use a later version.";
    expect(dialog.versionError).toBe(said);
    expect(dialog.error()).toBe("");
    expect(dialog.reloadRequired()).toBe(false);
    dialog.version = [1, 4, 0];
    expect(dialog.versionError).toBe(said);
    await dialog.submit();
    expect(request).toHaveBeenCalledOnce();
    dialog.version = [2, 5, 0];
    expect(dialog.versionError).toBe("");
    await dialog.submit();
    expect(saved).toHaveBeenCalledOnce();
  });
  for (const [language, texts] of [
    [
      "en",
      [
        "Only the owner of this artifact can renumber it.",
        "This version has been published and can no longer be renumbered.",
        "This draft was not renumbered. A newer version exists, or another change to its versions is in progress.",
      ],
    ],
    [
      "hu",
      [
        "Ezt az erőforrást csak a tulajdonosa számozhatja át.",
        "Ezt a verziót már közzétették, ezért nem számozható át.",
        "A vázlat átszámozása nem történt meg. Van újabb verzió, vagy a verziók egy másik módosítása folyamatban van.",
      ],
    ],
  ] as const)
    it.each([
      [403, "versioningOnlyByOwner", texts[0], false],
      [400, "publishedArtifactCanNotBeChanged", texts[1], false],
      [409, "versioningOnlyOnLatest", texts[2], true],
    ] as const)(`says why in ${language} for a %i under %s`, async (status, code, text, reload) => {
      const { dialog, saved } = await open(successor(), language);
      dialog.version = [3, 0, 0];
      request.mockRejectedValueOnce(refusal(status, code));
      await dialog.submit();
      expect(dialog.error()).toBe(text);
      expect(dialog.reloadRequired()).toBe(reload);
      expect(dialog.inspectionRequired()).toBe(false);
      expect(dialog.version).toEqual([3, 0, 0]);
      expect(saved).not.toHaveBeenCalled();
    });
  it("shows the server's words for a version it calls invalid", async () => {
    const { dialog } = await open(successor());
    dialog.version = [3, 0, 0];
    request.mockRejectedValueOnce(refusal(400, "invalidInput", "invalidVersion"));
    await dialog.submit();
    expect(dialog.error()).toBe("The server's own words");
    expect(dialog.reloadRequired()).toBe(false);
  });
});

describe("Recovering a renumbering", () => {
  it.each([0, 409, 412, 428, 500])("after a %i reloads the draft and sends the version with its new revision", async (status) => {
    const { dialog, saved } = await open(successor());
    dialog.version = [3, 0, 0];
    request.mockRejectedValueOnce(new HttpError(status, "Refused"));
    await dialog.submit();
    expect(dialog.reloadRequired()).toBe(true);
    await dialog.submit();
    expect(request).toHaveBeenCalledOnce();
    // Someone else renumbered it meanwhile.
    snapshot.mockResolvedValue({ data: successor("2.1.0"), etag: '"newer"' });
    await dialog.load();
    expect(dialog.reloadRequired()).toBe(false);
    expect(dialog.version).toEqual([3, 0, 0]);
    expect(saved).not.toHaveBeenCalled();
    await dialog.submit();
    expect(request).toHaveBeenLastCalledWith(address, "PATCH", { newVersion: "3.0.0" }, '"newer"');
    expect(saved).toHaveBeenCalledOnce();
  });
  it("finishes when the draft already has the version whose reply was lost", async () => {
    const { dialog, saved } = await open(successor());
    dialog.version = [3, 0, 0];
    request.mockRejectedValueOnce(new HttpError(0, "No reply"));
    await dialog.submit();
    snapshot.mockResolvedValue({ data: successor("3.0.0"), etag: '"newer"' });
    await dialog.load();
    expect(saved).toHaveBeenCalledExactlyOnceWith({ id, name: "Study metadata" });
    expect(request).toHaveBeenCalledOnce();
  });
  it("stops when the person may no longer renumber the draft", async () => {
    const { dialog, saved } = await open(successor());
    dialog.version = [3, 0, 0];
    request.mockRejectedValueOnce(refusal(409, "versioningOnlyOnLatest"));
    await dialog.submit();
    report.mockResolvedValue({
      data: { ...successor(), currentUserPermissions: { capabilities: ["readResource"], availableActions: [] } },
      etag: null,
    });
    await dialog.load();
    expect(dialog.error()).toBe("The current resource permissions do not allow this operation.");
    expect(dialog.reloadRequired()).toBe(true);
    await dialog.submit();
    expect(request).toHaveBeenCalledOnce();
    expect(saved).not.toHaveBeenCalled();
  });
});
