import { TestBed } from "@angular/core/testing";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Backend, HttpError } from "./backend.service";
import { DownloadDialog, downloadFilename, downloadFormats } from "./download-dialog";
import { provideWorkspaceTranslations } from "./i18n";
import { Resource } from "./resource";
import { host } from "../testing/host";
import { instances } from "../testing/instance";

const element: Resource = {
  "@id": "https://repo.metadatacenter.org/template-elements/10000000-0000-4000-8000-000000000001",
  resourceType: "element",
  "schema:name": "Preparation / instrument: Änderung",
  currentUserPermissions: { capabilities: ["readResource"] },
};
const path = "/template-elements/10000000-0000-4000-8000-000000000001";
const settle = () => new Promise((resolve) => setTimeout(resolve));

const originalShowModal = Object.getOwnPropertyDescriptor(HTMLDialogElement.prototype, "showModal");

describe("Download dialog", () => {
  let raw: ReturnType<typeof vi.fn>;
  const saved: { name: string; content: Blob }[] = [];

  beforeEach(() => {
    saved.length = 0;
    raw = vi.fn(async () => new Response("name: x\n"));
    TestBed.configureTestingModule({
      providers: [
        provideWorkspaceTranslations(),
        { provide: Backend, useValue: { raw, path: () => path } },
      ],
    });
    // jsdom implements no modal dialogs.
    HTMLDialogElement.prototype.showModal = function () {
      this.open = true;
    };
    let content: Blob;
    vi.spyOn(URL, "createObjectURL").mockImplementation((blob) => {
      content = blob as Blob;
      return "blob:saved";
    });
    vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => undefined);
    vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (
      this: HTMLAnchorElement,
    ) {
      saved.push({ name: this.download, content });
    });
  });
  afterEach(() => {
    vi.restoreAllMocks();
    if (originalShowModal) Object.defineProperty(HTMLDialogElement.prototype, "showModal", originalShowModal);
    else Reflect.deleteProperty(HTMLDialogElement.prototype, "showModal");
  });

  async function open(resource = element) {
    const fixture = TestBed.createComponent(DownloadDialog);
    fixture.componentRef.setInput("resource", resource);
    const closed = vi.fn();
    fixture.componentInstance.closed.subscribe(closed);
    fixture.detectChanges();
    await fixture.whenStable();
    const buttons = () =>
      instances(host(fixture).querySelectorAll(".download-formats button"), HTMLButtonElement, "format");
    const choose = async (name: string) => {
      buttons().find((b) => b.textContent?.trim() === name)?.click();
      await settle();
      fixture.detectChanges();
    };
    return { fixture, closed, buttons, choose };
  }

  it("offers each type the formats the server writes for it", () => {
    const names = (resourceType: Resource["resourceType"]) =>
      downloadFormats({ ...element, resourceType }).map((f) => f.key.replace("Download.", ""));
    for (const type of ["template", "element", "field"] as const)
      expect(names(type)).toEqual(["Yaml", "CompactYaml", "JsonSchema"]);
    expect(names("value-constraint")).toEqual(["Yaml", "CompactYaml", "Json"]);
    expect(names("instance")).toEqual(["Yaml", "CompactYaml", "JsonLd", "NQuads"]);
    expect(names("folder")).toEqual([]);
  });

  it("saves the YAML the server renders, under the artifact's own name, and closes", async () => {
    const { closed, buttons, choose } = await open();
    expect(buttons().map((b) => b.textContent?.trim())).toEqual(["YAML", "Compact YAML", "JSON Schema"]);
    await choose("Compact YAML");
    expect(raw.mock.calls[0]?.slice(0, 5)).toEqual([
      `${path}?format=yaml&compact=true`, "GET", undefined, undefined, "application/yaml",
    ]);
    expect(saved.map((s) => s.name)).toEqual(["Preparation-instrument-Änderung-element-compact.yaml"]);
    expect(await saved[0]?.content.text()).toBe("name: x\n");
    expect(closed).toHaveBeenCalledOnce();
  });

  it("saves the stored JSON indented, with every number as it was written", async () => {
    raw.mockResolvedValue(new Response('{"schema:name":"x","minValue":12345678901234567891}'));
    const { choose } = await open();
    await choose("JSON Schema");
    expect(raw.mock.calls[0]?.[0]).toBe(`${path}?format=jsonld`);
    expect(saved[0]?.name).toBe("Preparation-instrument-Änderung-element.json");
    expect(await saved[0]?.content.text()).toBe('{\n  "schema:name": "x",\n  "minValue": 12345678901234567891\n}');
  });

  it("states a refusal, saves nothing and stays open for another try", async () => {
    raw.mockRejectedValueOnce(new HttpError(406, "This artifact has no YAML form."));
    const { fixture, closed, buttons, choose } = await open();
    await choose("YAML");
    expect(host(fixture).querySelector('[role="alert"]')?.textContent).toContain("no YAML form");
    expect(saved).toEqual([]);
    expect(closed).not.toHaveBeenCalled();
    expect(buttons().every((b) => !b.disabled)).toBe(true);
    await choose("YAML");
    expect(saved).toHaveLength(1);
  });

  it("saves nothing once the dialog has closed", async () => {
    let answer: (r: Response) => void = () => undefined;
    raw.mockReturnValue(new Promise<Response>((resolve) => (answer = resolve)));
    const { fixture, choose } = await open();
    await choose("YAML");
    fixture.destroy();
    answer(new Response("late"));
    await settle();
    expect(saved).toEqual([]);
  });

  it("names a file after an artifact whose name holds nothing a file name can", () => {
    const [yaml] = downloadFormats(element);
    expect(downloadFilename({ ...element, "schema:name": "///" }, yaml!)).toBe("cedar-element.yaml");
  });
});
