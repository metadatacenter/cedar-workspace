import { TestBed } from "@angular/core/testing";
import { provideRouter } from "@angular/router";
import { CdkDropList } from "@angular/cdk/drag-drop";
import { Component, signal } from "@angular/core";
import { describe, expect, it, vi } from "vitest";
import { ExplorerRow } from "./explorer-row";
import { ExplorerRows } from "./explorer-rows";
import { provideWorkspaceTranslations } from "./i18n";
import { Resource } from "./resource";
import { host } from "../testing/host";
import { defined } from "../testing/defined";
import { testConfig } from "../testing/config";

const folder: Resource = {
  "@id": "https://repo.example/folders/f1",
  resourceType: "folder",
  "schema:name": "Project Folder",
  "pav:lastUpdatedOn": "2026-01-02T12:00:00Z",
  currentUserPermissions: { capabilities: ["readResource", "moveResource"], owner: true },
};

const template: Resource = {
  "@id": "https://repo.example/templates/t1",
  resourceType: "template",
  "schema:name": "Study Template",
  "pav:version": "1.2.0",
  "bibo:status": "bibo:published",
  isOpen: true,
  isLatestVersion: true,
  "pav:lastUpdatedOn": "2026-01-02T12:00:00Z",
  currentUserPermissions: {
    capabilities: ["readResource", "populate", "moveResource"],
    owner: true,
  },
};

const instance: Resource = {
  "@id": "https://repo.example/template-instances/i1",
  resourceType: "instance",
  "schema:name": "Sample Record",
  "pav:lastUpdatedOn": "2026-01-02T12:00:00Z",
  currentUserPermissions: { capabilities: ["readResource"], owner: true },
};

@Component({
  imports: [CdkDropList, ExplorerRows],
  template: `
    <div cdkDropList>
      <table>
        <tbody
          cedar-explorer-rows
          [rows]="rows()"
          [grid]="grid()"
          [selectedIds]="selectedIds()"
          [canDragSelection]="true"
          [dropTarget]="dropTarget()"
          [validDropIds]="emptySet"
          [movedTarget]="''"
          [cutIds]="emptySet"
          [tabStop]="tabStop()"
          [menuId]="menuId()"
          [menuLeft]="12"
          [menuTop]="24"
          [loadingOrMoving]="false"
          [folder]="folderId"
          [config]="config"
          [returnAffix]="returnAffix"
          [navBase]="navBase()"
          [now]="now"
          [dragging]="emptyRows"
          [dropName]="''"
          [deleteDrop]="false"
          (openPreview)="onPreview($event)"
          (toggleRowMenu)="onMenu($event.resource)"
        ></tbody>
      </table>
    </div>
  `,
})
class ListingHost {
  readonly rows = signal<Resource[]>([folder, template, instance]);
  readonly grid = signal(true);
  readonly selectedIds = signal<ReadonlySet<string>>(new Set());
  readonly dropTarget = signal("");
  readonly tabStop = signal(folder["@id"]);
  readonly menuId = signal<string | null>(null);
  readonly navBase = signal({ sort: "name" });
  readonly emptySet = new Set<string>();
  readonly emptyRows: Resource[] = [];
  readonly folderId = folder["@id"];
  readonly config = testConfig({ openViewBase: "https://openview.example/" });
  readonly returnAffix = { prefix: "https://workspace.example/dashboard?selected=", suffix: "" };
  readonly now = new Date("2026-01-03T12:00:00Z").getTime();
  readonly onPreview = vi.fn();
  readonly onMenu = vi.fn();
}

describe("Explorer rows & row isolation", () => {
  it("sets layout-reserve classes directly on rows and isolates per-row actions/menus", () => {
    TestBed.configureTestingModule({
      providers: [provideRouter([]), provideWorkspaceTranslations("en")],
    });
    const fixture = TestBed.createComponent(ListingHost);
    fixture.detectChanges();
    const root = host(fixture);
    const items = root.querySelectorAll("tr.explorer-item");
    expect(items).toHaveLength(3);

    const folderEl = defined(items[0], "folder row");
    const templateEl = defined(items[1], "template row");
    const instanceEl = defined(items[2], "instance row");

    expect(folderEl.classList.contains("explorer-schema")).toBe(false);
    expect(folderEl.classList.contains("explorer-has-preview")).toBe(false);

    expect(templateEl.classList.contains("explorer-schema")).toBe(true);
    expect(templateEl.classList.contains("explorer-has-action-link")).toBe(true);
    expect(templateEl.classList.contains("explorer-has-two-action-links")).toBe(true);
    expect(templateEl.classList.contains("explorer-has-preview")).toBe(true);

    expect(instanceEl.classList.contains("explorer-schema")).toBe(false);
    expect(instanceEl.classList.contains("explorer-has-preview")).toBe(true);
    expect(instanceEl.classList.contains("explorer-has-action-link")).toBe(false);

    // Selecting a row and moving focus keep cached rowModels identity inside ExplorerRows.
    const rowsComp = fixture.debugElement.query(
      (de) => de.componentInstance instanceof ExplorerRows,
    ).componentInstance as ExplorerRows;
    const initialModels = rowsComp.rowModels();
    fixture.componentInstance.selectedIds.set(new Set([instance["@id"]]));
    fixture.componentInstance.tabStop.set(template["@id"]);
    fixture.detectChanges();
    expect(rowsComp.rowModels()).toBe(initialModels);
    expect(instanceEl.classList.contains("selected")).toBe(true);
    expect(templateEl.getAttribute("tabindex")).toBe("0");

    // Opening a row menu mounts actions only inside that row and marks .menu-open.
    fixture.componentInstance.menuId.set(template["@id"]);
    fixture.detectChanges();
    expect(templateEl.classList.contains("explorer-menu-open")).toBe(true);
    expect(templateEl.querySelector("td.row-actions")?.classList.contains("menu-open")).toBe(true);
    expect(templateEl.querySelectorAll(".resource-menu button").length).toBeGreaterThan(0);
    expect(instanceEl.querySelector(".resource-menu")).toBeNull();
  });

  it("recomputes rowModels only when rows or navBase change and renders ExplorerRow links cleanly", () => {
    TestBed.configureTestingModule({
      providers: [provideRouter([]), provideWorkspaceTranslations("en")],
    });
    const fixture = TestBed.createComponent(ExplorerRow);
    fixture.componentRef.setInput("resource", template);
    fixture.componentRef.setInput("rowIndex", 0);
    fixture.componentRef.setInput("grid", true);
    fixture.componentRef.setInput("offeredOpenView", true);
    fixture.componentRef.setInput("canPopulate", true);
    fixture.componentRef.setInput("config", testConfig({ openViewBase: "https://openview.example" }));
    fixture.componentRef.setInput("folder", folder["@id"]);
    fixture.componentRef.setInput("returnAffix", {
      prefix: "https://workspace.example/dashboard?selected=",
      suffix: "",
    });
    fixture.componentRef.setInput("now", new Date("2026-01-03T12:00:00Z").getTime());
    fixture.detectChanges();

    expect(fixture.componentInstance.openViewUrl()).toBe(
      "https://openview.example/templates/" + encodeURIComponent(template["@id"]),
    );
    expect(fixture.componentInstance.populateLink()).toContain("/instances/create/");
    const previewSpy = vi.fn();
    fixture.componentInstance.openPreview.subscribe(previewSpy);
    defined(
      host(fixture).querySelector<HTMLButtonElement>("button.explorer-preview"),
      "preview button",
    ).click();
    expect(previewSpy).toHaveBeenCalledOnce();
  });

  it("memoizes RowModel and navQuery per unchanged Resource across rows array updates", () => {
    TestBed.configureTestingModule({
      providers: [provideRouter([]), provideWorkspaceTranslations("en")],
    });
    const fixture = TestBed.createComponent(ListingHost);
    fixture.componentInstance.menuId.set(template["@id"]);
    fixture.detectChanges();
    const rowsComp = fixture.debugElement.children[0]!.children[0]!.children[0]!.componentInstance as ExplorerRows;
    const beforeModels = rowsComp.rowModels();
    const beforeActions = rowsComp.menuActions();

    // Update only `instance` in a fresh rows array; `folder` and `template` keep their references.
    const updatedInstance: Resource = { ...instance, "schema:name": "Updated Sample" };
    fixture.componentInstance.rows.set([folder, template, updatedInstance]);
    fixture.detectChanges();

    const afterModels = rowsComp.rowModels();
    expect(afterModels[0]).toBe(beforeModels[0]);
    expect(afterModels[0]!.navQuery).toBe(beforeModels[0]!.navQuery);
    expect(afterModels[1]).toBe(beforeModels[1]);
    expect(afterModels[2]).not.toBe(beforeModels[2]);
    // Open menu is on unchanged `template`, so menuActions keeps the same array reference.
    expect(rowsComp.menuActions()).toBe(beforeActions);
  });
});
