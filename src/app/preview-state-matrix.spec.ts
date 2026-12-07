import { TestBed } from "@angular/core/testing";
import { afterEach, expect, it, vi } from "vitest";
import { ArtifactPreview } from "./artifact-preview";
import { Backend } from "./backend.service";
import { CeeLoader } from "./cee-loader";
import { ExactDecimal, JsonSourcePolicy } from "./json-policy";

afterEach(() => vi.unstubAllGlobals());
for (const type of ["template", "element", "field", "instance"]) {
  for (const staleEvent of ["ready", "error"] as const) {
    it(`${type}: a removed viewer's ${staleEvent} cannot settle or destroy its replacement`, async () => {
      for (const name of ["cedar-embeddable-editor", "cedar-embeddable-field"])
        if (!customElements.get(name))
          customElements.define(name, class extends HTMLElement {});
      Object.defineProperty(HTMLDialogElement.prototype, "showModal", {
        configurable: true,
        value: vi.fn(),
      });
      const artifact = {
        "@id": "artifact",
        "schema:name": "Preview",
        "schema:isBasedOn": "template",
      };
      vi.stubGlobal(
        "fetch",
        vi.fn().mockResolvedValue({ ok: true, json: async () => ({}) }),
      );
      TestBed.configureTestingModule({
        providers: [
          {
            provide: Backend,
            useValue: {
              request: vi.fn().mockResolvedValue({ data: artifact }),
            },
          },
          {
            provide: CeeLoader,
            useValue: { load: vi.fn().mockResolvedValue(undefined) },
          },
        ],
      });
      const fixture = TestBed.createComponent(ArtifactPreview);
      fixture.componentRef.setInput("resource", {
        ...artifact,
        resourceType: type,
      });
      fixture.detectChanges();
      const preview = fixture.componentInstance;
      await vi.waitFor(() =>
        expect(preview.mount.nativeElement.firstElementChild).not.toBeNull(),
      );
      const viewer = () =>
        preview.mount.nativeElement.firstElementChild as HTMLElement & {
          eventHandler: { ready(): void; error(message: string): void };
        };
      const first = viewer();
      first.eventHandler.ready();
      preview.toggleTryOut();
      const second = viewer();
      expect(second).not.toBe(first);
      expect(preview.loading()).toBe(true);
      if (staleEvent === "error") first.eventHandler.error("obsolete error");
      else first.eventHandler.ready();
      expect(viewer()).toBe(second);
      expect(preview.error()).toBeNull();
      expect(preview.loading()).toBe(true);
      second.eventHandler.ready();
      expect(preview.loading()).toBe(false);
      preview.toggleTryOut();
      const third = viewer();
      second.eventHandler.error("old trial error");
      third.eventHandler.ready();
      expect(preview.error()).toBeNull();
      expect(preview.trying()).toBe(false);
      fixture.destroy();
      third.eventHandler.error("disposed error");
      expect(preview.error()).toBeNull();
    });
  }
}

/** A preview of `artifact` as a `type`, drawn into a viewer that records its inputs. */
async function previewOf(type: string, artifact: Record<string, unknown>) {
  for (const name of ["cedar-embeddable-editor", "cedar-embeddable-field"])
    if (!customElements.get(name))
      customElements.define(name, class extends HTMLElement {});
  Object.defineProperty(HTMLDialogElement.prototype, "showModal", {
    configurable: true,
    value: vi.fn(),
  });
  vi.stubGlobal(
    "fetch",
    vi.fn().mockResolvedValue({ ok: true, json: async () => ({}) }),
  );
  TestBed.configureTestingModule({
    providers: [
      {
        provide: Backend,
        useValue: { request: vi.fn().mockResolvedValue({ data: artifact }) },
      },
      {
        provide: CeeLoader,
        useValue: { load: vi.fn().mockResolvedValue(undefined) },
      },
    ],
  });
  const fixture = TestBed.createComponent(ArtifactPreview);
  fixture.componentRef.setInput("resource", { ...artifact, resourceType: type });
  fixture.detectChanges();
  const preview = fixture.componentInstance;
  await vi.waitFor(() =>
    expect(preview.mount.nativeElement.firstElementChild).not.toBeNull(),
  );
  const viewer = () =>
    preview.mount.nativeElement.firstElementChild as HTMLElement & {
      eventHandler: { ready(): void; error(message: string): void };
      templateObject?: Record<string, unknown>;
      fieldObject?: Record<string, unknown>;
    };
  return { fixture, preview, viewer };
}

for (const trying of [false, true])
  it(`keeps a drawn preview when CEE reports a failure inside it (${trying ? "Try out" : "read-only"})`, async () => {
    const { fixture, preview, viewer } = await previewOf("template", {
      "@id": "artifact",
      "schema:name": "Preview",
    });
    if (trying) {
      viewer().eventHandler.ready();
      preview.toggleTryOut();
    }
    const shown = viewer();
    shown.eventHandler.ready();
    shown.eventHandler.error("Terminology search failed");
    expect(preview.error()).toBeNull();
    expect(viewer()).toBe(shown);
    fixture.destroy();
  });

it("cannot preview an artifact CEE refuses before drawing it", async () => {
  const { fixture, preview, viewer } = await previewOf("template", {
    "@id": "artifact",
    "schema:name": "Preview",
  });
  viewer().eventHandler.error("Unreadable template");
  expect(preview.error()).toBe("Preview.Unavailable");
  expect(preview.mount.nativeElement.firstElementChild).toBeNull();
  fixture.destroy();
});

// A bound beyond what a double holds is read as an exact number, which the viewer must receive as
// one. CEE refuses a bound that is not a JSON number.
for (const type of ["template", "field"])
  it(`gives the ${type} viewer the artifact's exact numbers, in both modes`, async () => {
    const artifact = JsonSourcePolicy.parse(
      '{"@id":"artifact","schema:name":"Preview","_valueConstraints":{"minValue":9007199254740993,"maxValue":0.10000000000000001}}',
    );
    const { fixture, preview, viewer } = await previewOf(type, artifact);
    const exact = () => {
      const shown = viewer();
      const input = type === "field" ? shown.fieldObject : shown.templateObject;
      const bounds = input?.["_valueConstraints"] as Record<string, unknown>;
      return [bounds["minValue"], bounds["maxValue"]].map((value) => [
        ExactDecimal.isExact(value),
        JsonSourcePolicy.stringify(value),
      ]);
    };
    const expected = [
      [true, "9007199254740993"],
      [true, "0.10000000000000001"],
    ];
    expect(exact()).toEqual(expected);
    viewer().eventHandler.ready();
    preview.toggleTryOut();
    expect(exact()).toEqual(expected);
    fixture.destroy();
  });
