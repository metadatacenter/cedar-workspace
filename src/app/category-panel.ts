import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  ElementRef,
  Injector,
  computed,
  effect,
  inject,
  input,
  output,
  signal,
  untracked,
} from "@angular/core";
import { TranslatePipe } from "@ngx-translate/core";
import { Backend } from "./backend.service";
import { CategoryChoice, categoryChoices, categoryPath, validCategoryTree } from "./category";
import { returnFocus } from "./focus-return";
import { GroupPicker } from "./group-picker";
import { I18n } from "./i18n";
import { Icon } from "./icon";
import { OperationCoordinator } from "./operation-coordinator";
import { Resource, can } from "./resource";
import { validResourceReport } from "./resource-report";
import { ServerLanguage } from "./server-text";
import { Tooltip } from "./tooltip";

/** What adding or removing a category changed: the artifact's categories, and what to say of it. */
export interface CategoryChange {
  resource: Pick<Resource, "@id" | "categories">;
  notice: string;
}

/**
 * An artifact's categories, which someone who may edit the artifact can add and remove. Each change
 * is saved as it is made. Only the categories the person may use are offered.
 */
@Component({
  selector: "cedar-category-panel",
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [GroupPicker, Icon, ServerLanguage, Tooltip, TranslatePipe],
  templateUrl: "./category-panel.html",
  styleUrl: "./category-panel.scss",
})
export class CategoryPanel {
  readonly resource = input.required<Resource>();
  readonly changed = output<CategoryChange>();
  readonly choices = signal<CategoryChoice[] | null>(null);
  readonly busy = signal(false);
  readonly error = signal("");
  /** Whether what the panel shows may be out of date, so that it is read again before a change. */
  readonly stale = signal(false);
  private readonly api = inject(Backend);
  private readonly i18n = inject(I18n);
  private readonly injector = inject(Injector);
  private readonly host: ElementRef<HTMLElement> = inject(ElementRef);
  private readonly state = new OperationCoordinator<"read" | "write">();

  readonly editable = computed(() => can(this.resource(), "updateResource"));
  /** The artifact's categories, in the order of their paths. */
  readonly tags = computed(() => {
    const choices = new Map((this.choices() ?? []).map((choice) => [choice.id, choice]));
    return (this.resource().categories ?? [])
      .flatMap((path) => {
        const last = path.at(-1);
        if (!last) return [];
        const removable =
          this.editable() && !!choices.get(last["@id"])?.capabilities.includes("detachCategory");
        return [{ id: last["@id"], label: categoryPath(path), removable }];
      })
      .sort((a, b) => a.label.localeCompare(b.label, this.i18n.language, { numeric: true }));
  });
  private readonly usable = computed(() =>
    (this.choices() ?? []).filter((choice) => choice.capabilities.includes("attachCategory")),
  );
  /** Whether the person may edit the artifact and yet has no category to give it. */
  readonly noneUsable = computed(
    () => this.editable() && this.choices() !== null && !this.usable().length,
  );
  readonly offered = computed(() => {
    const choicesById = new Map((this.choices() ?? []).map((choice) => [choice.id, choice]));
    const blocked = new Set<string>();
    for (const tag of this.tags()) {
      blocked.add(tag.id);
      for (const ancestorId of choicesById.get(tag.id)?.ancestorIds ?? []) blocked.add(ancestorId);
    }
    return this.usable().filter((choice) => !blocked.has(choice.id));
  });

  constructor() {
    inject(DestroyRef).onDestroy(() => this.state.dispose());
    const shown = computed(() => JSON.stringify([this.resource()["@id"], this.editable()]));
    effect(() => {
      shown();
      untracked(() => {
        this.state.cancel("read", "write");
        this.choices.set(null);
        this.busy.set(false);
        this.error.set("");
        this.stale.set(false);
        // Someone who may not edit the artifact changes nothing, so what they may use is not read.
        if (this.editable()) void this.load();
      });
    });
  }

  private async readChoices(signal: AbortSignal) {
    const { data } = await this.api.request<unknown>(
      "/categories/tree", "GET", undefined, undefined, signal,
    );
    if (!validCategoryTree(data)) throw new Error(this.i18n.t("Categories.InvalidTree"));
    return categoryChoices(data, this.i18n.language);
  }
  private async readCategories(resource: Resource, signal: AbortSignal) {
    const { data } = await this.api.report(resource, signal);
    if (!validResourceReport(data, resource))
      throw new Error(this.i18n.t("Errors.InvalidResourceReport"));
    return data.categories ?? [];
  }

  /** Read the categories the person may use and, after a failed change, the artifact's own. */
  async load() {
    const resource = this.resource();
    const refresh = this.stale();
    const operation = this.state.begin("read");
    this.busy.set(true);
    this.error.set("");
    try {
      const [choices, categories] = await Promise.all([
        this.readChoices(operation.signal),
        refresh ? this.readCategories(resource, operation.signal) : undefined,
      ]);
      if (!operation.current()) return;
      this.choices.set(choices);
      this.stale.set(false);
      if (categories) this.changed.emit({ resource: { "@id": resource["@id"], categories }, notice: "" });
      operation.finish();
    } catch (e) {
      operation.fail(e);
      if (operation.current()) this.error.set(e instanceof Error ? e.message : String(e));
    } finally {
      if (operation.current()) this.busy.set(false);
    }
  }
  add(id: string) {
    return this.change("attach", id, this.offered().find((choice) => choice.id === id)?.label);
  }
  remove(tag: { id: string; label: string; removable: boolean }) {
    return this.change("detach", tag.id, tag.removable ? tag.label : undefined);
  }
  private async change(command: "attach" | "detach", id: string, label: string | undefined) {
    if (label === undefined || this.busy() || this.stale() || !this.editable()) return;
    const resource = this.resource();
    const beforeTags = this.tags();
    const focused = document.activeElement;
    const operation = this.state.begin("write");
    this.busy.set(true);
    this.error.set("");
    try {
      await this.api.request<unknown>(`/command/${command}-categories`, "POST", {
        artifactId: resource["@id"],
        categoryIds: [id],
      });
      if (!operation.current()) return;
      // The reply describes the artifact as it was before the change, so its report is read again.
      const categories = await this.readCategories(resource, operation.signal);
      if (!operation.current()) return;
      const afterIds = new Set(categories.map((path) => path.at(-1)?.["@id"]).filter((x): x is string => !!x));
      const replaced = command === "attach" ? beforeTags.filter((tag) => !afterIds.has(tag.id)) : [];
      const notice =
        replaced.length > 0
          ? this.i18n.t("Categories.Replaced", {
              previous: replaced.map((tag) => tag.label).join(", "),
              name: label,
            })
          : this.i18n.t(command === "attach" ? "Categories.Added" : "Categories.Removed", { name: label });
      this.changed.emit({
        resource: { "@id": resource["@id"], categories },
        notice,
      });
      operation.finish();
    } catch (e) {
      operation.fail(e);
      if (operation.current()) {
        // The change may have been refused because a role was withdrawn, or made and only its
        // outcome lost. Both leave what is shown in doubt.
        this.stale.set(true);
        this.error.set(e instanceof Error ? e.message : String(e));
      }
    } finally {
      if (operation.current()) {
        this.busy.set(false);
        // Removing a category removes the button that did it, and Retry replaces both controls. Focus
        // goes to the search rather than to another category's button, where a second press of the
        // key would remove that category too.
        const usable = (control: string) =>
          this.host.nativeElement.querySelector<HTMLElement>(`${control}:not(:disabled)`);
        returnFocus(focused, () => usable("input") ?? usable("button"), this.injector);
      }
    }
  }
}
