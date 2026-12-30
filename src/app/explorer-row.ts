import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  input,
  output,
} from "@angular/core";
import { type Params, RouterLink } from "@angular/router";
import { FriendlyDatePipe } from "./friendly-date";
import { I18n } from "./i18n";
import { Icon } from "./icon";
import { Tooltip } from "./tooltip";
import {
  Config,
  Resource,
  ResourceType,
  can,
  collections,
  offeredInOpenView,
  resourceIcon,
  resourceLink,
  statusLanguage,
  statusText,
  title,
  versioned,
} from "./resource";
import { resourcePathId, resourceSelector } from "./resource-address";
// Declares window.makeOpenEnabled from runtime settings.
import type {} from "./settings";

export interface Action {
  id: string;
  label: string;
  enabled: boolean;
}

/** A selection of several items, which the Move of any one of them takes together. */
export interface MovedTogether {
  count: number;
  allowed: boolean;
}

/** Actions available for a resource row or inspector menu, translated via `i18n`. */
export function actions(r: Resource, i18n: Pick<I18n, "t">, together?: MovedTogether): Action[] {
  const cap = (key: string) => can(r, key);
  const label = (key: string) => i18n.t(key);
  return [
    {
      id: "populate",
      label: label("ResourceActions.Populate"),
      enabled: r.resourceType === "template" && cap("populate"),
    },
    {
      id: "open",
      label: label("ResourceActions.Open"),
      enabled: cap("readResource"),
    },
    {
      id: "permissions",
      label: label("ResourceActions.Permissions"),
      enabled: cap("readResource"),
    },
    {
      id: "copy",
      label: label("ResourceActions.Copy"),
      enabled: r.resourceType !== "folder" && cap("copyFromResource"),
    },
    {
      id: "download",
      label: label("ResourceActions.Download"),
      enabled: r.resourceType !== "folder" && cap("readResource"),
    },
    {
      id: "move",
      label: together
        ? i18n.t("Explorer.MoveSelected", { count: together.count })
        : label("ResourceActions.Move"),
      enabled: together ? together.allowed : cap("moveResource"),
    },
    {
      id: "rename",
      label: label("ResourceActions.Rename"),
      enabled: cap("updateResource"),
    },
    ...(r.resourceType === "instance"
      ? []
      : [
          {
            id: "publish",
            label: label("ResourceActions.Publish"),
            enabled: cap("publish"),
          },
          {
            id: "renumber",
            label: label("ResourceActions.RenumberDraft"),
            enabled: cap("publish"),
          },
          {
            id: "draft",
            label: label("ResourceActions.CreateDraft"),
            enabled: cap("createDraft"),
          },
        ]),
    {
      id: "delete",
      label: label("ResourceActions.Delete"),
      enabled: cap("deleteResource"),
    },
    {
      id: "make-open",
      label: label("ResourceActions.MakeOpen"),
      enabled: window.makeOpenEnabled !== false && cap("enableOpenView"),
    },
    {
      id: "make-not-open",
      label: label("ResourceActions.MakeNotOpen"),
      enabled: window.makeOpenEnabled !== false && cap("disableOpenView"),
    },
    {
      id: "openview",
      label: label("ResourceActions.OpenInOpenView"),
      enabled: offeredInOpenView(r),
    },
  ].filter((action) => {
    // Applicability comes from the resource kind; capabilities still gate valid actions.
    switch (action.id) {
      case "populate":
        return r.resourceType === "template";
      case "copy":
      case "download":
        return r.resourceType !== "folder";
      case "renumber":
        // The server lets the person who may publish a draft renumber it, and no other version has a
        // number to change. Until the draft's report says what the person may do, the action is listed
        // disabled, so that the answer for their own draft moves no action below it.
        return (
          versioned(r) &&
          r["bibo:status"] === "bibo:draft" &&
          (!r.currentUserPermissions || action.enabled)
        );
      case "publish":
      case "draft":
        return ["template", "element", "field", "value-constraint"].includes(
          r.resourceType,
        );
      default:
        return true;
    }
  });
}

export interface ReturnAffix {
  prefix: string;
  suffix: string;
}

interface ExplorerRowLabels {
  untitled: string;
  unversioned: string;
  version: string;
  status: string;
  cut: string;
  previewLabel: string;
  shared: string;
  moveHere: string;
  openInOpenView: string;
  populateTemplate: string;
  actions: string;
  artifactActions: string;
  resourceTypes: Record<ResourceType, string>;
}

const labelCache = new WeakMap<I18n, { version: number; labels: ExplorerRowLabels }>();

function getRowLabels(i18n: I18n): ExplorerRowLabels {
  const version = i18n.version();
  let cached = labelCache.get(i18n);
  if (!cached || cached.version !== version) {
    cached = {
      version,
      labels: {
        untitled: i18n.t("Common.Untitled"),
        unversioned: i18n.t("Dashboard.Unversioned"),
        version: i18n.t("Common.Version"),
        status: i18n.t("Dashboard.Status"),
        cut: i18n.t("Explorer.Cut"),
        previewLabel: i18n.t("Preview.Label"),
        shared: i18n.t("Sharing.Shared"),
        moveHere: i18n.t("Explorer.MoveHere"),
        openInOpenView: i18n.t("Dashboard.OpenInOpenView"),
        populateTemplate: i18n.t("Dashboard.PopulateTemplate"),
        actions: i18n.t("Dashboard.Actions"),
        artifactActions: i18n.t("Dashboard.ArtifactActions"),
        resourceTypes: {
          folder: i18n.t("ResourceTypes.folder"),
          template: i18n.t("ResourceTypes.template"),
          element: i18n.t("ResourceTypes.element"),
          field: i18n.t("ResourceTypes.field"),
          instance: i18n.t("ResourceTypes.instance"),
          "value-constraint": i18n.t("ResourceTypes.value-constraint"),
        },
      },
    };
    labelCache.set(i18n, cached);
  }
  return cached.labels;
}

export const emptyRowQuery: Params = {};
export const emptyRowActions: Action[] = [];

@Component({
  selector: "tr[cedar-explorer-row]",
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [Icon, FriendlyDatePipe, RouterLink, Tooltip],
  host: {
    role: "row",
    class: "explorer-item",
    "[class.explorer-schema]": "isSchema()",
    "[class.selected]": "selected()",
    "[attr.aria-selected]": "selected()",
    "[attr.data-resource-id]": "resource()['@id']",
    "[attr.data-drop-id]": "isFolder() ? resource()['@id'] : null",
    "[class.explorer-drop-target]": "dropTarget()",
    "[class.explorer-drop-eligible]": "dropEligible()",
    "[class.explorer-move-complete]": "moved()",
    "[class.explorer-cut]": "cut()",
    "[class.explorer-has-action-link]": "offeredOpenView() || canPopulate()",
    "[class.explorer-has-two-action-links]": "offeredOpenView() && canPopulate()",
    "[class.explorer-has-preview]": "grid() && canPreview()",
    "[class.explorer-menu-open]": "menuOpen()",
    "[attr.tabindex]": "isTabStop() ? 0 : -1",
  },
  template: `<ng-content /><td role="gridcell">
      <span class="explorer-heading">
        <span
          class="resource-icon"
          [attr.data-type]="resource().resourceType"
          [cedarTooltip]="typeLabel()"
          aria-hidden="true"
          ><cedar-icon [name]="iconName()"
        /></span>
        @if(grid() && isSchema()){
        <span class="explorer-release">
          <span [cedarTooltip]="labels().version"
            >{{resource()['pav:version'] || labels().unversioned}}</span
          >
          <!-- The hidden space keeps the version and status apart when the dot is not read. -->
          <span class="sr-only">&ngsp;</span>
          <span aria-hidden="true"> · </span>
          <span
            class="explorer-status"
            [attr.lang]="statusLang()"
            [cedarTooltip]="labels().status"
            >{{statusLabel()}}</span
          >
        </span>
        }
      </span>
      <!-- The list view shows the type only as an icon, and the icon's help needs a pointer. -->
      @if(!grid()){<span class="sr-only">{{typeLabel()}}</span>}
      <span class="explorer-title">
      @if(grid()){<span
        class="explorer-name"
        [id]="'resource-name-' + rowIndex()"
        [cedarTooltip]="rowTitle()"
        >{{rowTitle()}}</span
      >} @else if(isFolder()) {
      <a
        [id]="'resource-name-' + rowIndex()"
        routerLink="/dashboard"
        [queryParams]="navQuery()"
        [attr.tabindex]="controlTabindex()"
        (click)="$event.stopPropagation()"
        >{{rowTitle()}}</a
      >
      } @else if(itemLink()) {
      <a
        [id]="'resource-name-' + rowIndex()"
        [cedarTooltip]="rowTitle()"
        [href]="itemLink()"
        [attr.tabindex]="controlTabindex()"
        (click)="$event.stopPropagation()"
        >{{rowTitle()}}</a
      >
      } @else {
      <span
        class="explorer-name"
        [id]="'resource-name-' + rowIndex()"
        [cedarTooltip]="rowTitle()"
        >{{rowTitle()}}</span
      >
      } @if(resource().isShared){&ngsp;
      <span class="explorer-mark">
      <button
        class="explorer-shared"
        type="button"
        aria-haspopup="dialog"
        [attr.tabindex]="controlTabindex()"
        [attr.aria-expanded]="sharedOpen()"
        [attr.aria-controls]="sharedOpen() ? 'shared-with' : null"
        [attr.aria-label]="sharedAria()"
        [cedarTooltip]="sharedOpen() ? null : labels().shared"
        (mousedown)="$event.stopPropagation()"
        (touchstart)="$event.stopPropagation()"
        (click)="toggleShared.emit($event)"
      >
        <cedar-icon name="groups" size="small" />
      </button>
      </span>
      }
      </span>
      @if(cut()){<span class="sr-only">&ngsp;({{labels().cut}})</span>}
    </td>
    <td role="gridcell">
      @if(grid() && canPreview()){
      <button
        class="explorer-preview"
        type="button"
        [attr.tabindex]="controlTabindex()"
        [cedarTooltip]="labels().previewLabel"
        [attr.data-preview-id]="resource()['@id']"
        [attr.aria-label]="previewAria()"
        (mousedown)="$event.stopPropagation()"
        (touchstart)="$event.stopPropagation()"
        (click)="$event.stopPropagation(); openPreview.emit()"
      >
        <cedar-icon name="preview" />
      </button>
      } @if(isFolder() && dropTarget()) {
      <span class="explorer-drop-hint"
        ><cedar-icon name="folder" size="small" />{{labels().moveHere}}</span
      >
      } @else {
      <span class="explorer-modified">
        @if(grid()){<span class="explorer-kind">{{typeLabel()}} · </span>}
        <time
          [attr.datetime]="resource()['pav:lastUpdatedOn'] || null"
          [cedarTooltip]="resource()['pav:lastUpdatedOn'] || null"
          >{{resource()['pav:lastUpdatedOn'] | friendlyDate:now():i18n.version()}}</time
        >
      </span>
      }
    </td>
    @if(!grid()){
    <td role="gridcell">
      @if(isSchema()){
      {{resource()['pav:version'] || labels().unversioned}}<span
        class="sr-only"
        >&ngsp;</span
      ><span
        aria-hidden="true"
      > · </span
      >@if(statusLang(); as lang){<span [attr.lang]="lang"
        >{{statusLabel()}}</span
      >}@else{<ng-container>{{statusLabel()}}</ng-container>}
      }
    </td>
    }
    <td role="gridcell" class="row-actions" [class.menu-open]="menuOpen()" (click)="$event.stopPropagation()">
      <!-- Every row's icon links have the same names, so the row's name describes each. -->
      @if(offeredOpenView()){<a
        [href]="openViewUrl()"
        target="_blank"
        rel="noopener noreferrer"
        [attr.aria-label]="labels().openInOpenView"
        [attr.aria-describedby]="'resource-name-' + rowIndex()"
        [attr.tabindex]="controlTabindex()"
        [cedarTooltip]="labels().openInOpenView"
        ><cedar-icon name="external" /></a
      >} @if(canPopulate()){<a
        class="explorer-populate"
        [href]="populateLink()"
        [attr.aria-label]="labels().populateTemplate"
        [attr.aria-describedby]="'resource-name-' + rowIndex()"
        [attr.tabindex]="controlTabindex()"
        [cedarTooltip]="labels().populateTemplate"
        ><cedar-icon name="populate" /></a
      >} @if(!grid() && canPreview()){
      <button
        type="button"
        [attr.tabindex]="controlTabindex()"
        [cedarTooltip]="labels().previewLabel"
        [attr.data-preview-id]="resource()['@id']"
        [attr.aria-label]="previewAria()"
        (mousedown)="$event.stopPropagation()"
        (touchstart)="$event.stopPropagation()"
        (click)="openPreview.emit()"
      >
        <cedar-icon name="preview" />
      </button>
      }
      <button
        (click)="toggleRowMenu.emit($event)"
        [attr.tabindex]="controlTabindex()"
        [attr.aria-expanded]="menuOpen()"
        [attr.aria-controls]="menuOpen() ? 'resource-menu' : null"
        [cedarTooltip]="labels().actions"
        [attr.aria-label]="actionsAria()"
      >
        <cedar-icon name="more" />
      </button>
      @if(menuOpen()){
      <div
        id="resource-menu"
        class="resource-menu"
        role="group"
        [attr.aria-label]="labels().artifactActions"
        [style.left.px]="menuLeft()"
        [style.top.px]="menuTop()"
        (keydown)="menuKeyDown.emit($event)"
      >
        @for(a of menuActions();track a.id){<button
          [disabled]="!a.enabled"
          (click)="menuAction.emit(a.id)"
        >
          {{a.label}}</button
        >}
      </div>
      }
    </td>`,
})
export class ExplorerRow {
  protected readonly i18n = inject(I18n);
  readonly labels = computed(() => getRowLabels(this.i18n));

  readonly resource = input.required<Resource>();
  readonly rowIndex = input.required<number>();
  readonly grid = input.required<boolean>();
  readonly selected = input(false);
  readonly dropTarget = input(false);
  readonly dropEligible = input(false);
  readonly moved = input(false);
  readonly cut = input(false);
  readonly isTabStop = input(false);
  readonly offeredOpenView = input(false);
  readonly canPopulate = input(false);
  readonly menuOpen = input(false);
  readonly menuLeft = input(0);
  readonly menuTop = input(0);
  readonly menuActions = input<Action[]>(emptyRowActions);
  readonly sharedOpen = input(false);
  readonly folder = input("");
  readonly config = input.required<Config>();
  readonly returnAffix = input.required<ReturnAffix>();
  readonly navQuery = input<Params>(emptyRowQuery);
  readonly now = input.required<number>();

  readonly openPreview = output<void>();
  readonly toggleRowMenu = output<MouseEvent>();
  readonly menuKeyDown = output<KeyboardEvent>();
  readonly menuAction = output<string>();
  readonly toggleShared = output<MouseEvent>();

  readonly isFolder = computed(() => this.resource().resourceType === "folder");
  readonly canPreview = computed(() => this.resource().resourceType !== "folder");
  readonly iconName = computed(() => resourceIcon(this.resource().resourceType));
  readonly isSchema = computed(() => versioned(this.resource()));
  readonly typeLabel = computed(
    () => this.labels().resourceTypes[this.resource().resourceType],
  );
  readonly rowTitle = computed(() => title(this.resource(), this.labels().untitled));
  readonly statusLabel = computed(() => {
    this.i18n.version();
    return statusText(this.resource(), this.i18n);
  });
  readonly statusLang = computed(() => {
    this.i18n.version();
    return statusLanguage(this.resource(), this.i18n);
  });
  readonly controlTabindex = computed((): -1 | null =>
    this.isTabStop() ? null : -1,
  );
  readonly previewAria = computed(() => {
    this.i18n.version();
    return this.canPreview()
      ? this.i18n.t("Preview.For", { name: this.rowTitle() })
      : "";
  });
  readonly sharedAria = computed(() => {
    this.i18n.version();
    return this.i18n.t("Sharing.For", { name: this.rowTitle() });
  });
  readonly actionsAria = computed(() => {
    this.i18n.version();
    return this.i18n.t("Dashboard.ActionsFor", { name: this.rowTitle() });
  });
  private readonly returnTo = computed(() => {
    const affix = this.returnAffix();
    return (
      affix.prefix +
      encodeURIComponent(resourceSelector(this.resource()["@id"])) +
      affix.suffix
    );
  });
  readonly itemLink = computed(() => {
    const r = this.resource();
    if (this.grid() || r.resourceType === "folder") return "";
    return resourceLink(r, this.config(), this.folder(), this.returnTo(), false);
  });
  readonly populateLink = computed(() => {
    if (!this.canPopulate()) return "";
    return resourceLink(
      this.resource(),
      this.config(),
      this.folder(),
      this.returnTo(),
      true,
    );
  });
  readonly openViewUrl = computed(() => {
    if (!this.offeredOpenView()) return "";
    const r = this.resource();
    return (
      this.config().openViewBase.replace(/\/$/, "") +
      "/" +
      collections[r.resourceType] +
      "/" +
      encodeURIComponent(resourcePathId(r["@id"]))
    );
  });
}
