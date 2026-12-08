import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { CeeJsonObject } from "cedar-embeddable-editor";
import {
  MetadataDraft,
  MetadataDraftStore,
  metadataDraftScope,
  readMetadataDraft,
} from "./metadata-draft";
import { useDeploymentDomain } from "./resource-address";

const uuid = "0f8fad5b-d9cb-469f-a165-70867728950e";
const instance = `https://repo.example/template-instances/${uuid}`;
const template =
  "https://repo.example/templates/1b4e28ba-2fa1-11d2-883f-0016d3cca427";
const minted =
  "https://repo.example/template-instances/6fa459ea-ee8a-3ca4-894e-db77e160355e";

beforeEach(() => useDeploymentDomain("example"));
afterEach(() => useDeploymentDomain(null));

const editScope = () => metadataDraftScope("api", "user", "edit", uuid, "");
const createScope = () =>
  metadataDraftScope(
    "api",
    "user",
    "create",
    "1b4e28ba-2fa1-11d2-883f-0016d3cca427",
    "home",
  );
/** A complete draft for an edit or a create page. */
function complete(mode: "edit" | "create"): MetadataDraft {
  return {
    format: "cedar-workspace-draft",
    version: 1,
    scope: mode === "edit" ? editScope() : createScope(),
    draft: {
      format: "cedar-cee-draft",
      version: 1,
      template: { "@id": template },
      metadata: {},
      drafts: [],
    },
    name: "Name",
    baseline: "{}",
    baselineName: "Name",
    ...(mode === "edit" ? { saved: { "@id": instance } } : {}),
    etag: '"1"',
    reloadRequired: false,
    uncertainCreation: false,
  };
}
/** A draft as a tab may hold it: a complete one with fields replaced, possibly by values of the wrong type. */
const draft = (
  mode: "edit" | "create",
  overrides: Record<string, unknown> = {},
): Record<string, unknown> => ({ ...complete(mode), ...overrides });
const read = (
  value: Record<string, unknown>,
  scope = typeof value["scope"] === "string" ? value["scope"] : "",
) => readMetadataDraft(JSON.stringify(value), scope);
const pending = (overrides: Record<string, unknown> = {}) => ({
  purpose: "save",
  opened: { "@id": instance },
  submitted: { "@id": instance },
  etag: '"1"',
  typedName: "Name",
  metadata: {},
  needsElementIds: false,
  ...overrides,
});
const server = (overrides: Record<string, unknown> = {}) => ({
  key: "k",
  errors: [{ location: "/Title", message: "Missing" }],
  warnings: [],
  ...overrides,
});

describe("Recovery draft scope", () => {
  it("separates create pages by destination folder and ignores the folder when editing", () => {
    expect(metadataDraftScope("api", "u", "edit", "id", "home")).toBe(
      metadataDraftScope("api", "u", "edit", "id", "elsewhere"),
    );
    expect(metadataDraftScope("api", "u", "create", "id", "home")).not.toBe(
      metadataDraftScope("api", "u", "create", "id", "elsewhere"),
    );
  });
  it("stores each scope under its own key", () => {
    const store = new MetadataDraftStore(editScope(), sessionStorage);
    store.write(complete("edit"));
    expect(
      sessionStorage.getItem("cedar.metadata.draft:" + editScope()),
    ).not.toBeNull();
    expect(store.read()?.name).toBe("Name");
    store.clear();
    expect(store.read()).toBeNull();
  });
});

describe("Recovery draft reading", () => {
  it("accepts a complete draft for an edit or a create page", () => {
    expect(read(draft("edit")).name).toBe("Name");
    expect(read(draft("create")).name).toBe("Name");
    expect(
      read(draft("edit", { etag: null, server: server(), pending: pending() }))
        .etag,
    ).toBeNull();
  });
  it.each(["access", "acknowledgement"])("accepts a pending %s", (purpose) => {
    expect(
      read(draft("edit", { pending: pending({ purpose }) })).pending?.purpose,
    ).toBe(purpose);
  });
  it.each<[string, Record<string, unknown>]>([
    ["another format", { format: "other" }],
    ["another version", { version: 2 }],
    ["no editor draft", { draft: undefined }],
    ["another editor draft format", { draft: { format: "other", version: 1 } }],
    [
      "another editor draft version",
      { draft: { format: "cedar-cee-draft", version: 3 } },
    ],
    [
      "a v2 editor draft without opaque state",
      {
        draft: {
          format: "cedar-cee-draft",
          version: 2,
          hasUnfinishedDrafts: false,
        },
      },
    ],
    ["a name that is not text", { name: 1 }],
    ["a baseline that is not text", { baseline: {} }],
    ["a baseline name that is not text", { baselineName: null }],
    ["an ETag that is not text", { etag: 1 }],
    ["a reload flag that is not a flag", { reloadRequired: "no" }],
    ["a creation flag that is not a flag", { uncertainCreation: 0 }],
    ["a server key that is not text", { server: server({ key: 1 }) }],
    ["server errors that are not a list", { server: server({ errors: {} }) }],
    [
      "server warnings that are not a list",
      { server: server({ warnings: "none" }) },
    ],
    ["an empty server row", { server: server({ warnings: [null] }) }],
    [
      "a server row without a message",
      { server: server({ errors: [{ location: "/Title" }] }) },
    ],
    [
      "a server row without a location",
      { server: server({ errors: [{ message: "Missing" }] }) },
    ],
    [
      "an unknown pending purpose",
      { pending: pending({ purpose: "publish" }) },
    ],
    ["a pending ETag that is not text", { pending: pending({ etag: null }) }],
    [
      "a pending typed name that is not text",
      { pending: pending({ typedName: 1 }) },
    ],
    [
      "a pending element flag that is not a flag",
      { pending: pending({ needsElementIds: "yes" }) },
    ],
    ["no pending metadata", { pending: pending({ metadata: undefined }) }],
    ["no pending opened instance", { pending: pending({ opened: undefined }) }],
    [
      "no pending submitted instance",
      { pending: pending({ submitted: undefined }) },
    ],
    [
      "a pending opened instance of another identity",
      { pending: pending({ opened: { "@id": minted } }) },
    ],
    [
      "a pending submitted instance of another identity",
      { pending: pending({ submitted: { "@id": minted } }) },
    ],
    ["a saved instance of another identity", { saved: { "@id": minted } }],
    ["a saved instance without an identity", { saved: {} }],
    ["no saved instance", { saved: undefined }],
  ])("refuses an edit draft with %s", (_name, overrides) => {
    expect(() => read(draft("edit", overrides))).toThrow();
  });
  it("refuses a draft that is not an object or belongs to another scope", () => {
    expect(() => readMetadataDraft("null", editScope())).toThrow();
    expect(() => read(draft("edit"), createScope())).toThrow();
  });
  it("refuses a create draft that holds a saved instance or another template", () => {
    expect(() =>
      read(draft("create", { saved: { "@id": instance } })),
    ).toThrow();
    expect(() =>
      read(
        draft("create", {
          draft: {
            format: "cedar-cee-draft",
            version: 1,
            template: { "@id": minted },
          },
        }),
      ),
    ).toThrow();
  });
});

describe("Recovery draft creation identity", () => {
  const attempt = (overrides: Record<string, unknown> = {}) => ({
    submitted: { "@id": minted },
    metadata: {},
    typedName: "Name",
    needsElementIds: false,
    ...overrides,
  });
  const created = (
    creation: unknown,
    overrides: Record<string, unknown> = {},
  ) => draft("create", { creation, ...overrides });

  it("accepts a minted identity with or without an attempt", () => {
    expect(read(created({ id: minted })).creation).toEqual({ id: minted });
    expect(
      read(
        created(
          { id: minted, attempt: attempt() },
          { uncertainCreation: true },
        ),
      ).creation?.id,
    ).toBe(minted);
  });
  it("refuses an uncertain creation that records no attempt", () => {
    expect(() =>
      read(created({ id: minted }, { uncertainCreation: true })),
    ).toThrow();
  });
  it.each<[string, unknown]>([
    ["a creation that is not an object", "id"],
    ["a creation that is a list", [minted]],
    ["an identity that was not minted", { id: template }],
    ["an attempt that is not an object", { id: minted, attempt: "sent" }],
    [
      "an attempt without a submitted instance",
      { id: minted, attempt: attempt({ submitted: null }) },
    ],
    [
      "an attempt sent under another identity",
      { id: minted, attempt: attempt({ submitted: { "@id": instance } }) },
    ],
    [
      "an attempt without metadata",
      { id: minted, attempt: attempt({ metadata: [] }) },
    ],
    [
      "an attempt without a typed name",
      { id: minted, attempt: attempt({ typedName: null }) },
    ],
    [
      "an attempt without an element flag",
      { id: minted, attempt: attempt({ needsElementIds: 1 }) },
    ],
  ])("refuses %s", (_name, creation) => {
    expect(() => read(created(creation))).toThrow();
  });
  it("refuses a creation identity on an edit page", () => {
    expect(() => read(draft("edit", { creation: { id: minted } }))).toThrow();
  });
});
