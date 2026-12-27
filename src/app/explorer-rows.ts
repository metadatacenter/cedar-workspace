import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  input,
  output,
} from "@angular/core";
import type { Params } from "@angular/router";
import {
  CdkDrag,
  CdkDragEnd,
  CdkDragMove,
  CdkDragPreview,
  CdkDragStart,
} from "@angular/cdk/drag-drop";
import { DragPreview } from "./drag-preview";
import {
  ExplorerRow,
  ReturnAffix,
  actions,
  emptyRowActions,
  emptyRowQuery,
} from "./explorer-row";
import { I18n } from "./i18n";
import { Config, Resource, can, offeredInOpenView } from "./resource";

interface RowModel {
  resource: Resource;
  id: string;
  offeredOpenView: boolean;
  canPopulate: boolean;
  canDragOwn: boolean;
  navQuery: Params;
}

/**
 * Isolated `OnPush` listing body so parent form typing, inspector edits, and unrelated Zone ticks
 * skip checking every row unless listing data or row-display inputs actually changed.
 */
@Component({
  selector: "tbody[cedar-explorer-rows]",
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [ExplorerRow, DragPreview, CdkDrag, CdkDragPreview],
  template: `
    @for (m of rowModels(); track m.id; let row = $index) {
      <tr
        cedar-explorer-row
        [resource]="m.resource"
        [rowIndex]="row"
        [grid]="grid()"
        [selected]="selectedIds().has(m.id)"
        [dropTarget]="dropTarget() === m.id"
        [dropEligible]="validDropIds().has(m.id)"
        [moved]="movedTarget() === m.id"
        [cut]="cutIds().has(m.id)"
        [isTabStop]="tabStop() === m.id"
        [offeredOpenView]="m.offeredOpenView"
        [canPopulate]="m.canPopulate"
        [menuOpen]="menuId() === m.id"
        [menuLeft]="menuId() === m.id ? menuLeft() : 0"
        [menuTop]="menuId() === m.id ? menuTop() : 0"
        [menuActions]="menuId() === m.id ? menuActions() : emptyActions"
        [sharedOpen]="sharedId() === m.id"
        [folder]="folder()"
        [config]="config()"
        [returnAffix]="returnAffix()"
        [navQuery]="m.navQuery"
        [now]="now()"
        (focusin)="rowFocused.emit(m.id)"
        cdkDrag
        [cdkDragDisabled]="
          loadingOrMoving() || !(selectedIds().has(m.id) ? canDragSelection() : m.canDragOwn)
        "
        [cdkDragStartDelay]="{ mouse: 0, touch: 180 }"
        (cdkDragStarted)="dragStarted.emit({ resource: m.resource, event: $event })"
        (cdkDragMoved)="dragMoved.emit($event)"
        (cdkDragEnded)="dragEnded.emit($event)"
        (dblclick)="itemDoubleClicked.emit({ resource: m.resource, event: $event })"
        (openPreview)="openPreview.emit(m.resource)"
        (toggleRowMenu)="toggleRowMenu.emit({ resource: m.resource, event: $event })"
        (menuKeyDown)="menuKeyDown.emit($event)"
        (menuAction)="menuAction.emit({ action: $event, resource: m.resource })"
        (toggleShared)="toggleShared.emit({ resource: m.resource, event: $event })"
      >
        <ng-template cdkDragPreview>
          <cedar-drag-preview
            [resources]="dragging()"
            [destination]="dropName()"
            [deleteTarget]="deleteDrop()"
          />
        </ng-template>
      </tr>
    }
  `,
})
export class ExplorerRows {
  private readonly i18n = inject(I18n);
  readonly emptyActions = emptyRowActions;

  readonly rows = input.required<Resource[]>();
  readonly grid = input.required<boolean>();
  readonly selectedIds = input.required<ReadonlySet<string>>();
  readonly canDragSelection = input.required<boolean>();
  readonly canMoveSelection = input(false);
  readonly dropTarget = input("");
  readonly validDropIds = input.required<ReadonlySet<string>>();
  readonly movedTarget = input("");
  readonly cutIds = input.required<ReadonlySet<string>>();
  readonly tabStop = input("");
  readonly menuId = input<string | null>(null);
  readonly menuLeft = input(0);
  readonly menuTop = input(0);
  readonly sharedId = input<string | null>(null);
  readonly loadingOrMoving = input(false);
  readonly folder = input("");
  readonly config = input.required<Config>();
  readonly returnAffix = input.required<ReturnAffix>();
  readonly navBase = input<Params>(emptyRowQuery);
  readonly now = input.required<number>();
  readonly dragging = input.required<Resource[]>();
  readonly dropName = input("");
  readonly deleteDrop = input(false);

  readonly rowFocused = output<string>();
  readonly dragStarted = output<{ resource: Resource; event: CdkDragStart }>();
  readonly dragMoved = output<CdkDragMove>();
  readonly dragEnded = output<CdkDragEnd>();
  readonly itemDoubleClicked = output<{ resource: Resource; event: MouseEvent }>();
  readonly openPreview = output<Resource>();
  readonly toggleRowMenu = output<{ resource: Resource; event: MouseEvent }>();
  readonly menuKeyDown = output<KeyboardEvent>();
  readonly menuAction = output<{ action: string; resource: Resource }>();
  readonly toggleShared = output<{ resource: Resource; event: MouseEvent }>();

  private cachedNavBase?: Params;
  private rowModelCache = new WeakMap<Resource, RowModel>();

  readonly rowModels = computed<RowModel[]>(() => {
    const base = this.navBase();
    if (this.cachedNavBase !== base) {
      this.cachedNavBase = base;
      this.rowModelCache = new WeakMap();
    }
    return this.rows().map((resource) => {
      let model = this.rowModelCache.get(resource);
      if (!model) {
        const id = resource["@id"];
        model = {
          resource,
          id,
          offeredOpenView: offeredInOpenView(resource),
          canPopulate: resource.resourceType === "template" && can(resource, "populate"),
          canDragOwn: can(resource, "moveResource") || can(resource, "deleteResource"),
          navQuery:
            resource.resourceType === "folder" ? { ...base, folderId: id } : emptyRowQuery,
        };
        this.rowModelCache.set(resource, model);
      }
      return model;
    });
  });

  private readonly menuRow = computed(() => {
    const id = this.menuId();
    if (!id) return undefined;
    return this.rows().find((r) => r["@id"] === id);
  });

  readonly menuActions = computed(() => {
    this.i18n.version();
    const match = this.menuRow();
    const selected = this.selectedIds();
    return match
      ? actions(
          match,
          this.i18n,
          selected.size > 1 && selected.has(match["@id"])
            ? { count: selected.size, allowed: this.canMoveSelection() }
            : undefined,
        )
      : emptyRowActions;
  });
}
