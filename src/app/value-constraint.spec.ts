import { TestBed } from "@angular/core/testing";
import { provideRouter, Router } from "@angular/router";
import { afterEach, describe, expect, it, vi } from "vitest";
import { CedarReaders } from "cedar-model-typescript-library";
import { previewValueConstraint } from "./artifact-preview";
import { Backend, HttpError } from "./backend.service";
import { writeRequiresRecovery } from "./write-failure";
import { I18n, provideWorkspaceTranslations } from "./i18n";
import { emptyFilters } from "./listing-filters";
import { storedPreferences } from "./listing-preferences";
import {
  Config,
  Resource,
  listingPath,
  offeredInOpenView,
  resourceIcon,
  resourceLink,
  validListing,
  versioned,
} from "./resource";
import { useDeploymentApi, useDeploymentDomain } from "./resource-address";
import { ResourceDialog } from "./resource-dialog";
import { ResourceFilters } from "./resource-filters";
import { validResourceReport } from "./resource-report";
import { Workspace, actions } from "./workspace";
import { testConfig } from "../testing/config";
import { defined } from "../testing/defined";
import { host } from "../testing/host";
import { instance, instances } from "../testing/instance";

/**
 * Isolated copies of the contract v1 value-constraint fixture identities
 * (manifest.json: definitions/text, definitions/numeric, definitions/branch).
 */
const specimenConstraint: Resource = {
  "@id":
    "https://repo.metadatacenter.org/value-constraints/10000000-0000-4000-8000-000000000001",
  resourceType: "value-constraint",
  "schema:name": "Specimen identifier",
  "schema:description":
    "Study specimen codes begin with SP- and contain 3 to 13 uppercase letters or digits after the prefix.",
  "pav:version": "1.2.2",
  "bibo:status": "bibo:published",
  ownedBy: "https://metadatacenter.org/users/owner-1",
  ownedByUserName: "Lab Owner",
  "pav:createdOn": "2026-07-01T10:00:00Z",
  "pav:lastUpdatedOn": "2026-07-02T12:00:00Z",
  currentUserPermissions: {
    owner: true,
    role: "manager",
    capabilities: [
      "readResource",
      "updateResource",
      "moveResource",
      "deleteResource",
      "copyFromResource",
      "manageGrants",
      "transferOwnership",
    ],
    availableActions: [
      "populate",
      "publish",
      "createDraft",
      "enableOpenView",
      "disableOpenView",
    ],
  },
};

const numericConstraint: Resource = {
  "@id":
    "https://repo.metadatacenter.org/value-constraints/10000000-0000-4000-8000-000000000002",
  resourceType: "value-constraint",
  "schema:name": "Percentage to one decimal place",
  "schema:description": "Percentage from zero through one hundred.",
  "pav:version": "1.3.3",
  "bibo:status": "bibo:published",
  ownedByUserName: "Lab Owner",
  "pav:lastUpdatedOn": "2026-07-02T12:00:00Z",
  currentUserPermissions: {
    role: "viewer",
    capabilities: ["readResource"],
    availableActions: [],
  },
};

const branchConstraint: Resource = {
  "@id":
    "https://repo.metadatacenter.org/value-constraints/10000000-0000-4000-8000-000000000003",
  resourceType: "value-constraint",
  "schema:name": "Epithelial cell types",
  "schema:description": "Cell Ontology branch used for epithelial cell typing.",
  "pav:version": "1.0.0",
  "bibo:status": "bibo:published",
  isOpen: true,
  isOpenImplicitly: true,
  currentUserPermissions: {
    role: "viewer",
    capabilities: ["readResource"],
  },
};

const homeFolder: Resource = {
  "@id": "https://repo.metadatacenter.org/folders/00000000-0000-4000-8000-000000000001",
  resourceType: "folder",
  "schema:name": "Lab Study",
  isOpen: true,
  currentUserPermissions: { capabilities: ["readResource", "createInFolder"] },
};

const sampleTemplate: Resource = {
  "@id": "https://repo.metadatacenter.org/templates/20000000-0000-4000-8000-000000000001",
  resourceType: "template",
  "schema:name": "Specimen Intake",
  "pav:version": "1.0.0",
  "bibo:status": "bibo:published",
  currentUserPermissions: { capabilities: ["readResource"] },
};

const sampleField: Resource = {
  "@id": "https://repo.metadatacenter.org/template-fields/30000000-0000-4000-8000-000000000001",
  resourceType: "field",
  "schema:name": "Specimen ID at collection",
  "pav:version": "1.0.0",
  "bibo:status": "bibo:draft",
  currentUserPermissions: { capabilities: ["readResource"] },
};

const config: Config = testConfig({
  resourceRestAPI: "https://resource.metadatacenter.org",
  templateDesignerFrontend: "https://designer.example",
  workspaceFrontend: "https://workspace.example",
  openViewBase: "https://openview.example",
});

type RequestFn = (
  path: string,
  method?: string,
  body?: unknown,
  etag?: string | null,
  signal?: AbortSignal,
) => Promise<{ data: unknown; etag?: string | null }>;

type ReportFn = (
  r: Resource,
  signal?: AbortSignal,
) => Promise<{ data: Resource }>;

async function renderMixedWorkspace(
  resources: Resource[],
  language: "en" | "hu" = "en",
  reportOverride?: ReportFn,
) {
  const request = vi.fn<RequestFn>(async (path: string) => ({
    data:
      path.includes("/contents") || path.includes("/search")
        ? { resources, totalCount: resources.length, pathInfo: [homeFolder] }
        : homeFolder,
  }));
  const report = vi.fn<ReportFn>(
    reportOverride ?? (async (r: Resource) => ({ data: { ...r, pathInfo: [homeFolder, r] } })),
  );
  const api = {
    init: vi.fn<() => Promise<boolean>>().mockResolvedValue(true),
    request,
    report,
    profile: { homeFolderId: homeFolder["@id"] },
    config,
  };
  TestBed.resetTestingModule();
  TestBed.configureTestingModule({
    imports: [Workspace],
    providers: [
      ...provideWorkspaceTranslations(language),
      provideRouter([]),
      { provide: Backend, useValue: api },
    ],
  });
  const fixture = TestBed.createComponent(Workspace);
  fixture.detectChanges();
  await vi.waitFor(() =>
    expect(fixture.componentInstance.currentFolder()).toBeDefined(),
  );
  await fixture.whenStable();
  fixture.detectChanges();
  return { fixture, api, request, report };
}

describe("Value constraint Workspace display support", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    useDeploymentDomain(null);
  });

  it("accepts mixed listings with value-constraint rows and rejects unknown experimental types", () => {
    const mixed = {
      resources: [
        homeFolder,
        sampleTemplate,
        sampleField,
        specimenConstraint,
        numericConstraint,
        branchConstraint,
      ],
      totalCount: 6,
      pathInfo: [homeFolder],
    };
    expect(validListing(mixed)).toBe(true);
    expect(
      validListing({
        resources: [{ "@id": "x", resourceType: "value-domain" }],
        totalCount: 1,
      }),
    ).toBe(false);
  });

  it("treats value-constraint as versioned, openable in Designer, OpenView-capable when open, with a registered icon", () => {
    expect(versioned(specimenConstraint)).toBe(true);
    expect(resourceIcon("value-constraint")).toBe("field-multi-list");
    expect(
      resourceLink(
        specimenConstraint,
        config,
        homeFolder["@id"],
        "https://workspace.example/dashboard",
        false,
      ),
    ).toContain("https://designer.example/value-constraints/edit/");
    expect(
      resourceLink(
        specimenConstraint,
        config,
        homeFolder["@id"],
        "https://workspace.example/dashboard",
        true,
      ),
    ).toBe("");
    vi.stubGlobal("makeOpenEnabled", true);
    expect(offeredInOpenView(branchConstraint)).toBe(true);
    expect(offeredInOpenView(specimenConstraint)).toBe(false);
  });

  it("displays mixed listing pages in grid and list view with localized type, version, status and plain-text name", async () => {
    const mixed = [sampleTemplate, sampleField, specimenConstraint, branchConstraint];
    const { fixture } = await renderMixedWorkspace(mixed, "en");
    const el = host(fixture);

    // Grid view shows all 4 rows, exact total, localized type and version/status.
    const gridRows = instances(el.querySelectorAll("tbody tr.explorer-item"), HTMLElement, "grid row");
    expect(gridRows).toHaveLength(4);
    expect(el.querySelector(".paging")?.textContent).toContain("Displaying 1–4 of 4");

    const vcGridRow = defined(
      gridRows.find((row) => row.dataset["resourceId"] === specimenConstraint["@id"]),
      "value-constraint grid row",
    );
    expect(vcGridRow.classList.contains("explorer-schema")).toBe(true);
    expect(vcGridRow.querySelector(".resource-icon")?.getAttribute("data-type")).toBe(
      "value-constraint",
    );
    expect(vcGridRow.querySelector(".resource-icon svg")?.getAttribute("data-cedar-icon")).toBe(
      "field-multi-list",
    );
    expect(vcGridRow.querySelector(".explorer-name")?.textContent?.trim()).toBe(
      "Specimen identifier",
    );
    expect(vcGridRow.querySelector(".explorer-kind")?.textContent?.trim()).toContain(
      "Value constraint",
    );
    expect(vcGridRow.querySelector(".explorer-release")?.textContent?.replace(/\s+/g, " ").trim()).toBe(
      "1.2.2 · Published",
    );
    // Value-constraint rows offer preview (eyeball) but no populate; open value-constraint carries OpenView link.
    expect(vcGridRow.querySelector(".explorer-preview")).not.toBeNull();
    expect(vcGridRow.querySelector('a[href^="https://openview.example/"]')).toBeNull();
    expect(vcGridRow.querySelector(".explorer-populate")).toBeNull();

    const openVcGridRow = defined(
      gridRows.find((row) => row.dataset["resourceId"] === branchConstraint["@id"]),
      "branch value-constraint grid row",
    );
    expect(
      openVcGridRow.querySelector('a[href^="https://openview.example/value-constraints/"]'),
    ).not.toBeNull();

    // List view renders value-constraint name as a Designer link, just like templates/fields.
    fixture.componentInstance.grid.set(false);
    fixture.detectChanges();
    const listRows = instances(el.querySelectorAll("tbody tr.explorer-item"), HTMLElement, "list row");
    const vcListRow = defined(
      listRows.find((row) => row.dataset["resourceId"] === specimenConstraint["@id"]),
      "value-constraint list row",
    );
    const firstCell = defined(vcListRow.querySelector("td"), "first cell");
    expect(firstCell.querySelector("a")?.getAttribute("href")).toContain(
      "https://designer.example/value-constraints/edit/",
    );
    expect(firstCell.querySelector("a")?.textContent?.trim()).toBe(
      "Specimen identifier",
    );
    expect(vcListRow.querySelectorAll("td")[2]?.textContent?.replace(/\s+/g, " ").trim()).toBe(
      "1.2.2 · Published",
    );
    expect(vcListRow.querySelector("[data-preview-id]")).not.toBeNull();

    const templateListRow = defined(
      listRows.find((row) => row.dataset["resourceId"] === sampleTemplate["@id"]),
      "template list row",
    );
    expect(templateListRow.querySelector("td a")?.getAttribute("href")).toContain(
      "https://designer.example/templates/edit/",
    );
  });

  it("localizes value-constraint type in Hungarian", async () => {
    const { fixture } = await renderMixedWorkspace([specimenConstraint], "hu");
    const el = host(fixture);
    expect(el.querySelector(".explorer-kind")?.textContent?.trim()).toContain("Értékkorlát");
  });

  it("shows Details, Version history and Permissions without dead links or preview buttons", async () => {
    const priorVersion: Resource = {
      ...specimenConstraint,
      "@id":
        "https://repo.metadatacenter.org/value-constraints/10000000-0000-4000-8000-000000000099",
      "pav:version": "1.0.0",
      "bibo:status": "bibo:published",
    };
    const fullReport: Resource = {
      ...specimenConstraint,
      pathInfo: [homeFolder, specimenConstraint],
      versions: [specimenConstraint, priorVersion],
    };
    expect(validResourceReport(fullReport, specimenConstraint)).toBe(true);

    const { fixture } = await renderMixedWorkspace([specimenConstraint], "en", async () => ({
      data: fullReport,
    }));
    await fixture.componentInstance.select(specimenConstraint);
    fixture.detectChanges();

    const el = host(fixture);
    const tabs = instances(el.querySelectorAll('[role="tab"]'), HTMLElement, "info tab");
    expect(tabs.map((tab) => tab.textContent?.trim())).toEqual(["Details", "Version"]);
    expect(el.querySelector(".information h2 svg")?.getAttribute("data-cedar-icon")).toBe(
      "field-multi-list",
    );
    expect(el.querySelector(".information")?.textContent).toContain("Value constraint");
    expect(el.querySelector(".information")?.textContent).toContain("Lab Owner");

    // Identifier links to Designer with Copy button and no CEE preview button.
    const identifierSection = defined(
      el.querySelector(".identifiers"),
      "identifier section",
    );
    expect(identifierSection.querySelector("a")?.getAttribute("href")).toContain(
      "https://designer.example/value-constraints/edit/",
    );
    expect(identifierSection.textContent).toContain(specimenConstraint["@id"]);
    expect(identifierSection.querySelector('[aria-label="Copy identifier"]')).not.toBeNull();
    expect(identifierSection.querySelector('[aria-label^="Preview "]')).not.toBeNull();
    expect(
      el.querySelector('.open-view a[href^="https://openview.example/value-constraints/"]'),
    ).not.toBeNull();

    // Version tab shows version, status and history with Designer link and no CEE preview.
    defined(tabs[1], "Version tab").click();
    fixture.detectChanges();
    const prevSection = defined(
      el.querySelector(".previous-versions"),
      "previous versions section",
    );
    expect(prevSection.querySelector("a")?.getAttribute("href")).toContain(
      "https://designer.example/value-constraints/edit/",
    );
    expect(prevSection.querySelector('[aria-label^="Preview "]')).not.toBeNull();
    expect(prevSection.textContent).toContain("Specimen identifier");
    expect(prevSection.textContent).toContain("1.0.0");

    // Permissions action opens Permissions dialog without navigating.
    await fixture.componentInstance.act("permissions", specimenConstraint);
    expect(fixture.componentInstance.dialog()).toEqual({
      action: "permissions",
      resource: specimenConstraint,
      folder: homeFolder["@id"],
    });
  });

  it("exposes Create +, full Field-parity actions, OpenView, and Details datatype/usage summary for value-constraint", async () => {
    vi.stubGlobal("makeOpenEnabled", true);
    const { fixture, request } = await renderMixedWorkspace([specimenConstraint, numericConstraint, branchConstraint], "en");
    request.mockImplementation(async (path: string) => {
      if (path.endsWith("/references")) {
        return {
          data: {
            totalCount: 3,
            restrictedCount: 1,
            references: [sampleTemplate, sampleField],
          },
        };
      }
      if (path.startsWith("/value-constraints/")) {
        return {
          data: {
            "@id": specimenConstraint["@id"],
            _valueConstraints: { datatype: "xsd:string", minLength: 3, maxLength: 16, regex: "^SP-" },
          },
        };
      }
      return {
        data:
          path.includes("/contents") || path.includes("/search")
            ? { resources: [specimenConstraint, numericConstraint, branchConstraint], totalCount: 3, pathInfo: [homeFolder] }
            : homeFolder,
      };
    });
    const el = host(fixture);

    // Create + menu includes Value constraint linking to /value-constraints/create.
    const createLabels = [
      ...el.querySelectorAll(".new-menu nav a, .new-menu nav button"),
    ].map((node) => node.textContent?.trim());
    expect(createLabels).toEqual(["Folder", "Template", "Element", "Field", "Value constraint"]);
    expect(
      el.querySelector("#button-create-value-constraint")?.getAttribute("href"),
    ).toContain("https://designer.example/value-constraints/create?");

    // Context menu for an editable value-constraint has full Field parity (never Populate).
    const editableActions = actions(specimenConstraint, TestBed.inject(I18n));
    expect(editableActions.map((a) => a.id)).toEqual([
      "open",
      "permissions",
      "copy",
      "download",
      "move",
      "rename",
      "publish",
      "draft",
      "delete",
      "make-open",
      "make-not-open",
      "openview",
    ]);
    expect(editableActions.find((a) => a.id === "open")?.enabled).toBe(true);
    expect(editableActions.find((a) => a.id === "copy")?.enabled).toBe(true);
    expect(editableActions.find((a) => a.id === "publish")?.enabled).toBe(true);
    expect(editableActions.find((a) => a.id === "draft")?.enabled).toBe(true);
    expect(editableActions.find((a) => a.id === "make-open")?.enabled).toBe(true);
    expect(editableActions.find((a) => a.id === "openview")?.enabled).toBe(false);

    // Open value-constraint enables Open in OpenView.
    const openActions = actions(branchConstraint, TestBed.inject(I18n));
    expect(openActions.find((a) => a.id === "openview")?.enabled).toBe(true);

    // Selecting a value-constraint displays datatype/rules and Used by N schemas (+ restricted count).
    await fixture.componentInstance.select(specimenConstraint);
    await vi.waitFor(() => expect(fixture.componentInstance.vcReferences()).not.toBeNull());
    fixture.detectChanges();
    const infoText = el.querySelector(".information")?.textContent ?? "";
    expect(infoText).toContain("Text");
    expect(infoText).toContain("3–16");
    expect(infoText).toContain("Used by 3 schemas");
    expect(infoText).toContain("+ 1 restricted schema");
    expect(infoText).toContain("Specimen Intake");
  });

  it.each(["publish", "make-open"] as const)("submits %s for a value constraint with its revision", async (action) => {
    useDeploymentApi("https://resource.metadatacenter.org");
    const request = vi.fn<RequestFn>(async () => ({ data: specimenConstraint, etag: '"rev-2"' }));
    const snapshot = vi.fn<
      (r: Resource) => Promise<{ data: Resource; etag: string | null }>
    >(async (r) => ({ data: r, etag: '"rev-1"' }));
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      providers: [
        ...provideWorkspaceTranslations("en"),
        {
          provide: Backend,
          useValue: {
            request,
            snapshot,
            path: Backend.prototype.path,
            config,
            userId: "owner-1",
          },
        },
      ],
    });
    const fixture = TestBed.createComponent(ResourceDialog);
    fixture.componentRef.setInput("action", action);
    fixture.componentRef.setInput("resource", action === "publish"
      ? { ...specimenConstraint, "bibo:status": "bibo:draft" }
      : specimenConstraint);
    fixture.componentRef.setInput("folder", homeFolder["@id"]);
    const modal = instance(host(fixture).querySelector("dialog"), HTMLDialogElement, "resource dialog");
    modal.showModal = () => { modal.open = true; };
    fixture.detectChanges();
    await fixture.whenStable();
    const dialog = fixture.componentInstance;
    expect(dialog.preparing()).toBe(false);
    if (action === "publish") dialog.version = [2, 0, 0];
    await dialog.submit();
    const path = "/value-constraints/10000000-0000-4000-8000-000000000001";
    expect(request).toHaveBeenCalledExactlyOnceWith(
      action === "publish" ? path + "/publication" : path,
      "PATCH",
      action === "publish" ? { newVersion: "2.0.0" } : { isOpen: true },
      '"rev-1"',
    );
  });

  it("preserves default discovery, explicit narrow legacy filters, preferences and filter popover icons", async () => {
    // Default listing omits resource_types so accessible value constraints are returned by default.
    const defaultUrl = new URL(
      listingPath(new URLSearchParams(), homeFolder["@id"], "name", 0),
      "https://api.example",
    );
    expect(defaultUrl.searchParams.has("resource_types")).toBe(false);

    // Explicit narrow legacy filter excludes value-constraint.
    const narrowUrl = new URL(
      listingPath(new URLSearchParams({ resource_types: "field,element" }), homeFolder["@id"], "name", 0),
      "https://api.example",
    );
    expect(narrowUrl.searchParams.get("resource_types")).toBe("element,field");

    // Stored preferences keep legacy narrow selections and accept value-constraint when explicitly saved.
    expect(storedPreferences({ resourceTypes: ["field", "element"] })?.resourceTypes).toEqual([
      "element",
      "field",
    ]);
    expect(storedPreferences({ resourceTypes: ["value-constraint"] })?.resourceTypes).toEqual([
      "value-constraint",
    ]);

    // Filter popover renders Value constraint option with its registered icon.
    const fixture = TestBed.createComponent(ResourceFilters);
    fixture.componentRef.setInput("value", emptyFilters());
    await fixture.whenStable();
    fixture.componentInstance.toggle("type");
    fixture.detectChanges();
    const labels = instances(
      host(fixture).querySelectorAll(".type-options label"),
      HTMLElement,
      "type filter label",
    );
    const vcOption = defined(
      labels.find((label) => label.textContent?.trim() === "Value constraint"),
      "Value constraint filter option",
    );
    expect(vcOption.querySelector("svg")?.getAttribute("data-cedar-icon")).toBe("field-multi-list");
  });

  it("does not demand reload recovery for disabled value-constraint switches or in-use binding conflicts", () => {
    expect(
      writeRequiresRecovery(
        new HttpError(403, "Definition writes are disabled", "valueConstraintNotUpdated", undefined, false, {}, "definitionWritesDisabled"),
      ),
    ).toBe(false);
    expect(
      writeRequiresRecovery(
        new HttpError(409, "Value constraint is referenced by a saved field", "valueConstraintInUse", undefined, false, {}, "valueConstraintBinding"),
      ),
    ).toBe(false);
    expect(writeRequiresRecovery(new HttpError(403, "Forbidden", "noWriteAccess"))).toBe(true);
  });

  it("projects all six ValueConstraint families into strict-readable TemplateField previews", () => {
    const reader = CedarReaders.json().getStrict().getTemplateFieldReader();
    const cases: Record<string, unknown>[] = [
      {
        "@type": "https://schema.metadatacenter.org/core/ValueConstraint",
        "schema:name": "CT1",
        "schema:description": "",
        "pav:createdOn": "2026-12-17T13:34:07-08:00",
        "pav:createdBy": "https://metadatacenter.org/users/u1",
        "pav:lastUpdatedOn": "2026-12-17T13:34:07-08:00",
        "oslc:modifiedBy": "https://metadatacenter.org/users/u1",
        "pav:version": "0.0.1",
        "bibo:status": "bibo:draft",
        "schema:schemaVersion": "1.7.0",
        _valueConstraints: {
          datatype: "iri",
          values: [
            {
              type: "class",
              sourceSystem: "bioportal",
              sourceAcronym: "MESH",
              sourceIri: "http://purl.bioontology.org/ontology/MESH",
              termIri: "http://purl.bioontology.org/ontology/MESH/D004194",
              termType: "class",
              termLabel: "Disease",
              links: {
                landingPage: "https://bioportal.bioontology.org/ontologies/MESH?p=classes&conceptid=http%3A%2F%2Fpurl.bioontology.org%2Fontology%2FMESH%2FD004194",
                icon: "https://terminology.metadatacenter.orgx/resources/icons/bioportal.png",
              },
            },
            {
              type: "branch",
              sourceSystem: "bioportal",
              sourceAcronym: "DOID",
              sourceName: "Human Disease Ontology",
              termBaseIri: "http://purl.obolibrary.org/obo/DOID_4",
              termBaseLabel: "disease",
              termMaxDepth: 0,
            },
            {
              type: "ontology",
              sourceSystem: "bioportal",
              sourceAcronym: "DOID",
              sourceName: "Human Disease Ontology",
              sourceUri: "https://data.bioontology.org/ontologies/DOID",
              exclusions: ["http://purl.obolibrary.org/obo/DOID_4"],
            },
          ],
        },
      },
      {
        "@type": "https://schema.metadatacenter.org/core/ValueConstraint",
        "schema:name": "Text VC",
        "schema:description": "desc",
        _valueConstraints: { datatype: "xsd:string", minLength: 2, maxLength: 10, regex: "^[A-Z]+$" },
      },
      {
        "@type": "https://schema.metadatacenter.org/core/ValueConstraint",
        "schema:name": "Num VC",
        "schema:description": "",
        _valueConstraints: { datatype: "xsd:decimal", minValue: 0, maxValue: 100, decimalPlaces: 2, unit: "mg" },
      },
      {
        "@type": "https://schema.metadatacenter.org/core/ValueConstraint",
        "schema:name": "Date VC",
        "schema:description": "",
        _valueConstraints: { datatype: "xsd:date" },
      },
      {
        "@type": "https://schema.metadatacenter.org/core/ValueConstraint",
        "schema:name": "DateTime VC",
        "schema:description": "",
        _valueConstraints: { datatype: "xsd:dateTime", granularity: "minute", timezoneEnabled: true },
      },
      {
        "@type": "https://schema.metadatacenter.org/core/ValueConstraint",
        "schema:name": "Dur VC",
        "schema:description": "",
        _valueConstraints: {
          datatype: "xsd:duration",
          coarsestGranularity: "year",
          finestGranularity: "day",
          minValue: "P1D",
          maxValue: "P1Y",
        },
      },
      {
        "@type": "https://schema.metadatacenter.org/core/ValueConstraint",
        "schema:name": "Bool VC",
        "schema:description": "",
        _valueConstraints: { datatype: "xsd:boolean" },
      },
    ];
    for (const vc of cases) {
      const projected = previewValueConstraint(vc as never);
      const parsed = reader.readFromObject(projected as never);
      expect(parsed.field.schema_name).toBe(vc["schema:name"]);
    }
  });

  it("projects an ontology operand's service address only where the operand states one", () => {
    const ontologiesOf = (operand: Record<string, unknown>) => {
      const projected = previewValueConstraint({
        "@type": "https://schema.metadatacenter.org/core/ValueConstraint",
        "schema:name": "Diseases",
        "schema:description": "",
        _valueConstraints: { datatype: "iri", values: [operand] },
      } as never);
      return (projected["_valueConstraints"] as Record<string, unknown>)["ontologies"];
    };
    const operand = {
      type: "ontology",
      sourceSystem: "bioportal",
      sourceAcronym: "DOID",
      sourceName: "Human Disease Ontology",
      sourceIri: "http://purl.obolibrary.org/obo/doid.owl",
    };

    expect(ontologiesOf(operand)).toEqual([
      {
        acronym: "DOID",
        name: "Human Disease Ontology",
        iri: "http://purl.obolibrary.org/obo/doid.owl",
        sourceSystem: "bioportal",
      },
    ]);
    expect(ontologiesOf({ ...operand, sourceUri: "https://data.bioontology.org/ontologies/DOID" })).toEqual([
      expect.objectContaining({ acronym: "DOID", uri: "https://data.bioontology.org/ontologies/DOID" }),
    ]);
  });

  it("preserves exclusions, intersections, includeInactive and branch operators in previewValueConstraint", () => {
    const reader = CedarReaders.json().getStrict().getTemplateFieldReader();
    const composed = previewValueConstraint({
      "@id": "https://repo.example/value-constraints/11111111-1111-4111-8111-111111111111",
      "@type": "https://schema.metadatacenter.org/core/ValueConstraint",
      "schema:name": "Mammals except 101 Mouse",
      "schema:description": "",
      "pav:version": "0.0.1",
      _valueConstraints: {
        datatype: "iri",
        includeInactive: true,
        values: [
          {
            type: "branch",
            sourceAcronym: "NCIT",
            sourceName: "NCIT",
            sourceSystem: "bioportal",
            termBaseIri: "http://ncicb.nci.nih.gov/xml/owl/EVS/Thesaurus.owl#C14234",
            termBaseLabel: "Mammalia",
            termMaxDepth: 0,
            operator: "descendant-of",
          },
        ],
        exclude: [
          {
            type: "class",
            sourceAcronym: "NCIT",
            sourceSystem: "bioportal",
            termIri: "http://ncicb.nci.nih.gov/xml/owl/EVS/Thesaurus.owl#C14567",
            termLabel: "101 Mouse",
            termType: "class",
          },
        ],
      },
    } as never);
    expect(composed["schema:schemaVersion"]).toBe("1.7.0");
    expect(composed["_valueConstraintRef"]).toEqual({
      id: "https://repo.example/value-constraints/11111111-1111-4111-8111-111111111111",
      version: "0.0.1",
    });
    const parsedComposed = reader.readFromObject(composed as never);
    expect(parsedComposed.field.schema_name).toBe("Mammals except 101 Mouse");
    const vcNode = composed["_valueConstraints"] as Record<string, unknown>;
    expect(vcNode["includeInactive"]).toBe(true);
    expect(Array.isArray(vcNode["exclude"]) && vcNode["exclude"].length).toBe(1);

    const flat = previewValueConstraint({
      "@type": "https://schema.metadatacenter.org/core/ValueConstraint",
      "schema:name": "Leaf mammals",
      "schema:description": "",
      _valueConstraints: {
        datatype: "iri",
        includeInactive: true,
        values: [
          {
            type: "branch",
            sourceAcronym: "NCIT",
            sourceName: "NCIT",
            termBaseIri: "http://ncicb.nci.nih.gov/xml/owl/EVS/Thesaurus.owl#C14234",
            termBaseLabel: "Mammalia",
            termMaxDepth: 0,
            operator: "descendant-leaf",
          },
        ],
      },
    } as never);
    const parsedFlat = reader.readFromObject(flat as never);
    expect(parsedFlat.field.schema_name).toBe("Leaf mammals");
    expect((flat["_valueConstraints"] as Record<string, unknown>)["includeInactive"]).toBe(true);
    expect(
      ((flat["_valueConstraints"] as Record<string, unknown>)["branches"] as Record<string, unknown>[])[0]?.["operator"],
    ).toBe("descendant-leaf");
  });
});
