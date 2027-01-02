import { ChangeDetectionStrategy, Component, ElementRef, Injector, afterNextRender, computed, inject, input, linkedSignal, output, signal } from "@angular/core";
import { TranslatePipe } from "@ngx-translate/core";
import { Backend } from "./backend.service";
import { FilterDirectory } from "./filter-directory";
import { type FilterOption, FilterOptions, toggled } from "./filter-options";
import { nameMatches } from "./folded";
import { GroupPicker } from "./group-picker";
import { I18n } from "./i18n";
import { Icon } from "./icon";
import { me, peopleLimit } from "./more-filters";
import { type Principal, principalName } from "./principal";
import { UserSearch } from "./user-search";

const uuid = (id: string) => id.slice(id.lastIndexOf("/") + 1);

/** Chooses the current user, and others by name. */
@Component({
  selector: "cedar-filter-people",
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [FilterOptions, GroupPicker, Icon, TranslatePipe],
  template: `
    <cedar-filter-options
      [label]="label()"
      [options]="options()"
      [chosen]="held()"
      [multiple]="true"
      [full]="full()"
      (picked)="pick($event)"
    />
    <div class="picker">
      <span class="sr-only" [id]="'filter-people-' + kind() + '-label'">{{ "MoreFilters.AddPerson" | translate }}</span>
      <cedar-group-picker
        class="inline"
        [id]="'filter-people-' + kind()"
        [label]="'MoreFilters.AddPerson' | translate"
        [labelledBy]="'filter-people-' + kind() + '-label'"
        [placeholder]="'MoreFilters.PersonPrompt' | translate"
        [find]="find()"
        [leftOut]="leftOut"
        [clearOnPick]="true"
        [disabled]="full()"
        (picked)="add($event)"
        (failed)="problem.set($event)"
      />
      <cedar-icon name="search" size="small" />
    </div>
    @if (problem()) {
      <p class="error" role="alert">{{ problem() }}</p>
    }
    <p class="hint">
      {{ (kind() === "owner" ? "MoreFilters.OwnerHint" : "MoreFilters.CreatorHint") | translate }}
    </p>
  `,
  styleUrls: ["./filter-body.scss", "./filter-box.scss"],
})
export class FilterPeople {
  readonly kind = input.required<"owner" | "creator">();
  readonly label = input.required<string>();
  readonly value = input.required<readonly string[]>();
  readonly changed = output<string[]>();
  readonly problem = signal("");
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly injector = inject(Injector);
  private readonly api = inject(Backend);
  private readonly i18n = inject(I18n);
  private readonly directory = inject(FilterDirectory);
  private readonly users = new UserSearch<Principal>(
    this.api,
    (user) => principalName(user, this.i18n),
    () => this.i18n.t("Permissions.InvalidResponse"),
    () => this.i18n.language,
  );
  /** What is chosen, which holds a choice from the moment it is made. */
  readonly held = linkedSignal<readonly string[]>(() => this.value());
  readonly full = computed(() => this.held().length >= peopleLimit);
  /** The people offered: the current user, and everyone chosen since the popover opened. */
  private readonly offered = signal<readonly string[]>([me]);
  readonly options = computed((): FilterOption[] => {
    this.i18n.version();
    return [...new Set([...this.offered(), ...this.held()])].map((value) => {
      const label = value === me ? this.i18n.t("MoreFilters.Me") : this.directory.name("person", value);
      return { value, label, icon: "user" };
    });
  });
  /** A search that leaves out everyone with a row of their own. */
  private ownName = "";
  readonly find = computed(() => {
    const own = this.directory.userId;
    const base = own.slice(0, own.lastIndexOf("/") + 1);
    const excluded = new Set([own, ...this.options().map(({ value }) => base + value)]);
    return this.users.excluding(excluded, (user) => {
      const name = principalName(user, this.i18n);
      if (user["@id"] === own) this.ownName = name;
      else this.directory.learn("person", uuid(user["@id"]), name);
    });
  });
  readonly leftOut = (text: string) => {
    const matches = (name: string) => nameMatches(name, text, this.i18n.language);
    const { firstName, lastName } = this.api.profile;
    if (matches(this.ownName) || matches([firstName, lastName].filter(Boolean).join(" ")) || matches(this.i18n.t("MoreFilters.Me")))
      return this.i18n.t(this.held().includes(me) ? "MoreFilters.AlreadySelected" : "MoreFilters.ChooseMe");
    const rows = this.options().filter(({ value, label }) => value !== me && matches(label));
    if (rows.some(({ value }) => !this.held().includes(value))) return this.i18n.t("MoreFilters.SelectAbove");
    return rows.length ? this.i18n.t("MoreFilters.AlreadySelected") : "";
  };
  pick(value: string) {
    // A person taken out keeps their row while the popover is open, so that a slip is put right in place.
    this.offered.set(this.options().map((option) => option.value));
    this.change(toggled(this.held(), value));
  }
  add(id: string) {
    const user = this.users.user(id);
    if (!user || this.full()) return;
    const value = uuid(id);
    if (this.held().includes(value)) return;
    const name = principalName(user, this.i18n);
    this.directory.learn("person", value, name);
    this.change([...this.held(), value]);
    // Only a pick that disables the search field needs to hand focus to its new row.
    if (this.full()) {
      afterNextRender(() => {
        const index = this.options().findIndex((option) => option.value === value);
        const box = this.host.nativeElement.querySelectorAll<HTMLInputElement>("cedar-filter-options input")[index];
        if (this.full() && box?.checked) box.focus();
      }, { injector: this.injector });
    }
  }
  private change(chosen: string[]) {
    this.held.set(chosen);
    this.changed.emit(chosen);
  }
}
