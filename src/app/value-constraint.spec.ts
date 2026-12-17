import { TestBed } from "@angular/core/testing";
import { provideRouter, Router } from "@angular/router";
import { afterEach, describe, expect, it, vi } from "vitest";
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
    // No preview or populate controls on value-constraint rows; open value-constraint carries OpenView link.
    expect(vcGridRow.querySelector(".explorer-preview")).toBeNull();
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
    expect(vcListRow.querySelector("[data-preview-id]")).toBeNull();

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
    expect(identifierSection.querySelector('[aria-label^="Preview "]')).toBeNull();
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
    expect(prevSection.querySelector('[aria-label^="Preview "]')).toBeNull();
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
    expect(infoText).toContain("xsd:string");
    expect(infoText).toContain("3–16");
    expect(infoText).toContain("Used by 3 schemas");
    expect(infoText).toContain("+ 1 restricted schema");
    expect(infoText).toContain("Specimen Intake");
  });

  it("submits publish and make-open ResourceDialog actions on value-constraint", async () => {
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
    const dialog = TestBed.runInInjectionContext(() => new ResourceDialog());
    dialog.action = "publish";
    dialog.resource = specimenConstraint;
    dialog.folder = homeFolder["@id"];
    dialog.ngOnInit();
    await vi.waitFor(() => expect(dialog.busy()).toBe(false));
    dialog.version = [2, 0, 0];
    await dialog.submit();
    expect(request).toHaveBeenCalledWith(
      expect.stringContaining("/value-constraints/10000000-0000-4000-8000-000000000001/publication"),
      "PATCH",
      { newVersion: "2.0.0" },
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
});
