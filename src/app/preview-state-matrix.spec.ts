import { TestBed } from "@angular/core/testing";
import { afterEach, expect, it, vi } from "vitest";
import { ArtifactPreview } from "./artifact-preview";
import { Backend } from "./backend.service";
import { CeeLoader } from "./cee-loader";
import { CevcdLoader } from "./cevcd-loader";
import { ExactDecimal, JsonSourcePolicy } from "./json-policy";
import type {
  CedarEmbeddableEditorElement,
  CedarEmbeddableFieldElement,
} from "cedar-embeddable-editor";
import { defined } from "../testing/defined";
import { jsonObject } from "../testing/json-object";

/** The viewer a preview draws: CEE's editor, or its field for a field. */
type Viewer = CedarEmbeddableEditorElement | CedarEmbeddableFieldElement;
/** The viewer a preview shows, which is the only element in its mount. */
function shownViewer(preview: ArtifactPreview): Viewer {
  const mount = preview.mount.nativeElement;
  const viewer =
    mount.querySelector("cedar-embeddable-editor") ??
    mount.querySelector("cedar-embeddable-field");
  if (!viewer || viewer !== mount.firstElementChild)
    throw new Error("Expected a viewer, found none");
  return viewer;
}
/** CEE's report that the viewer drew its form. */
const ready = (viewer: Viewer) => defined(viewer.eventHandler?.ready, "ready handler")();
/** CEE's report of a failure, which concerns no particular object. */
const failure = (viewer: Viewer, message: string) =>
  defined(viewer.eventHandler?.error, "error handler")(message, null);

// jsdom has no showModal. Each test stubs it, and the stub must not outlive the file, because a
// read-only stub stops later specs that run in the same worker from assigning their own.
afterEach(() => {
  vi.unstubAllGlobals();
  Reflect.deleteProperty(HTMLDialogElement.prototype, "showModal");
});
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
      const viewer = () => shownViewer(preview);
      const first = viewer();
      ready(first);
      preview.toggleTryOut();
      const second = viewer();
      expect(second).not.toBe(first);
      expect(preview.loading()).toBe(true);
      if (staleEvent === "error") failure(first, "obsolete error");
      else ready(first);
      expect(viewer()).toBe(second);
      expect(preview.error()).toBeNull();
      expect(preview.loading()).toBe(true);
      ready(second);
      expect(preview.loading()).toBe(false);
      preview.toggleTryOut();
      const third = viewer();
      failure(second, "old trial error");
      ready(third);
      expect(preview.error()).toBeNull();
      expect(preview.trying()).toBe(false);
      fixture.destroy();
      failure(third, "disposed error");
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
  const viewer = () => shownViewer(preview);
  return { fixture, preview, viewer };
}

for (const trying of [false, true])
  it(`keeps a drawn preview when CEE reports a failure inside it (${trying ? "Try out" : "read-only"})`, async () => {
    const { fixture, preview, viewer } = await previewOf("template", {
      "@id": "artifact",
      "schema:name": "Preview",
    });
    if (trying) {
      ready(viewer());
      preview.toggleTryOut();
    }
    const shown = viewer();
    ready(shown);
    failure(shown, "Terminology search failed");
    expect(preview.error()).toBeNull();
    expect(viewer()).toBe(shown);
    fixture.destroy();
  });

it("cannot preview an artifact CEE refuses before drawing it", async () => {
  const { fixture, preview, viewer } = await previewOf("template", {
    "@id": "artifact",
    "schema:name": "Preview",
  });
  failure(viewer(), "Unreadable template");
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
      const mount = preview.mount.nativeElement;
      const input =
        type === "field"
          ? defined(mount.querySelector("cedar-embeddable-field"), "field viewer").fieldObject
          : defined(mount.querySelector("cedar-embeddable-editor"), "template viewer").templateObject;
      const bounds = jsonObject(input?.["_valueConstraints"], "value constraints");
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
    ready(viewer());
    preview.toggleTryOut();
    expect(exact()).toEqual(expected);
    fixture.destroy();
  });

it("previews a value constraint with read-only CEVCD and switches to CEF on Try out", async () => {
  const loadArtifact = vi.fn();
  if (!customElements.get("cedar-embeddable-value-constraint-designer")) {
    customElements.define(
      "cedar-embeddable-value-constraint-designer",
      class extends HTMLElement {
        config: unknown;
        language = "en";
        readOnly = false;
        loadArtifact = loadArtifact;
      },
    );
  }
  if (!customElements.get("cedar-embeddable-field")) {
    customElements.define("cedar-embeddable-field", class extends HTMLElement {});
  }
  Object.defineProperty(HTMLDialogElement.prototype, "showModal", {
    configurable: true,
    value: vi.fn(),
  });
  const vc = {
    "@id": "https://repo.metadatacenter.org/value-constraints/1",
    "@type": "https://schema.metadatacenter.org/core/ValueConstraint",
    "schema:name": "Age",
    "schema:description": "Age in years",
    _valueConstraints: { datatype: "xsd:int", minValue: 0, maxValue: 120 },
  };
  vi.stubGlobal(
    "fetch",
    vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        terminologyBaseUrl: "https://terminology.metadatacenter.org/",
      }),
    }),
  );
  const ceeLoad = vi.fn().mockResolvedValue(undefined);
  const cevcdLoad = vi.fn().mockResolvedValue(undefined);
  TestBed.configureTestingModule({
    providers: [
      {
        provide: Backend,
        useValue: { request: vi.fn().mockResolvedValue({ data: vc }) },
      },
      { provide: CeeLoader, useValue: { load: ceeLoad } },
      { provide: CevcdLoader, useValue: { load: cevcdLoad } },
    ],
  });
  const fixture = TestBed.createComponent(ArtifactPreview);
  fixture.componentRef.setInput("resource", {
    ...vc,
    resourceType: "value-constraint",
  });
  fixture.detectChanges();
  const preview = fixture.componentInstance;
  await vi.waitFor(() => expect(preview.loading()).toBe(false));
  expect(cevcdLoad).toHaveBeenCalledTimes(1);
  expect(ceeLoad).not.toHaveBeenCalled();
  const cevcd = defined(
    preview.mount.nativeElement.querySelector(
      "cedar-embeddable-value-constraint-designer",
    ),
    "CEVCD viewer",
  );
  expect(cevcd.readOnly).toBe(true);
  expect(cevcd.config).toEqual({
    previewMode: true,
    terminologyBaseUrl: "https://terminology.metadatacenter.org/",
  });
  expect(loadArtifact).toHaveBeenCalledWith(vc);

  await preview.toggleTryOut();
  expect(ceeLoad).toHaveBeenCalledTimes(1);
  const cef = defined(
    preview.mount.nativeElement.querySelector("cedar-embeddable-field"),
    "CEF try-out viewer",
  );
  ready(cef);
  expect(preview.loading()).toBe(false);
  expect(preview.trying()).toBe(true);

  await preview.toggleTryOut();
  expect(
    preview.mount.nativeElement.querySelector(
      "cedar-embeddable-value-constraint-designer",
    ),
  ).not.toBeNull();
  expect(preview.loading()).toBe(false);
  expect(preview.trying()).toBe(false);
  fixture.destroy();
});
