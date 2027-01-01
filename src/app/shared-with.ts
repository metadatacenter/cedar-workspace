import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  ElementRef,
  Injector,
  OnInit,
  afterNextRender,
  computed,
  inject,
  input,
  output,
  signal,
} from "@angular/core";
import { TranslatePipe } from "@ngx-translate/core";
import { uniquePrincipals, validPermissions } from "./access-validation";
import { Backend } from "./backend.service";
import { I18n } from "./i18n";
import { Icon } from "./icon";
import { focusLeaves } from "./menu-focus";
import {
  type Permissions,
  type Principal,
  grantsGiven,
  listedGroups,
  principalName,
  roleName,
} from "./permissions-dialog";
import { groupDirectory, principalPages } from "./principal-pages";
import { Resource, title } from "./resource";
import { emailsForSharedNames } from "./shared-names";

/** How many people and groups the pop-up names before it only counts the rest. */
export const namedAtMost = 6;

/** One person or group a resource is shared with. */
interface SharedRow {
  id: string;
  name: string;
  email: string;
  role: string;
  isGroup: boolean;
}

/**
 * The pop-up a listing opens from the mark on a shared item. It names the people and groups who have a
 * role on the item itself, and leads to the item's permissions, which also show the roles that come from
 * folders. It opens beside the mark, and closes on Escape, on a click or a focus elsewhere, and when the
 * page scrolls or changes size, since the mark then leaves it.
 */
@Component({
  selector: "cedar-shared-with",
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [Icon, TranslatePipe],
  host: {
    id: "shared-with",
    role: "dialog",
    tabindex: "-1",
    "[attr.aria-label]": "label()",
    "[style.left.px]": "left()",
    "[style.top.px]": "top()",
    "(keydown)": "leaveByTab($event)",
    "(document:keydown.escape)": "close(true)",
    "(document:focusout)": "focusLeft($event)",
    "(window:resize)": "close(false)",
  },
  template: `<h2>{{ "Sharing.With" | translate }}</h2>
    <div class="shared-names" aria-live="polite" [attr.aria-busy]="!rows() && !failed()">
      @if (failed()) {
        <p>{{ "Sharing.Unread" | translate }}</p>
      } @else if (rows(); as rows) {
        @if (rows.length) {
          <ul>
            @for (row of named(); track row.id) {
              <li>
                <cedar-icon [name]="row.isGroup ? 'groups' : 'user'" size="small" />
                <span class="shared-name"
                  >{{ row.name }}
                  @if (row.email) {<span class="shared-email">{{ row.email }}</span>}</span
                >
                <span class="shared-role">{{ row.role }}</span>
              </li>
            }
          </ul>
        } @else {
          <p>{{ "Sharing.Nobody" | translate }}</p>
        }
        @if (rows.length > named().length) {
          <p class="shared-more">{{ "Sharing.More" | translate: { count: rows.length - named().length } }}</p>
        }
      } @else {
        <p>{{ "Common.Loading" | translate }}</p>
      }
    </div>
    <button type="button" (click)="permissions.emit()">{{ "Permissions.Title" | translate }}</button>`,
  styleUrl: "./shared-with.scss",
})
export class SharedWith implements OnInit {
  private readonly api = inject(Backend);
  private readonly i18n = inject(I18n);
  private readonly injector = inject(Injector);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly open = new AbortController();
  /**
   * What this was told before it had its inputs, or null once it has them. Angular puts the pop-up in the
   * page a task before it sets them, and a key, a resize or a change of focus can arrive in between.
   */
  private early: (() => void)[] | null = [];

  readonly resource = input.required<Resource>();
  /** The mark this was opened from, which it stands beside and gives focus back to. */
  readonly mark = input.required<HTMLElement>();
  readonly closed = output<void>();
  readonly permissions = output<void>();

  protected readonly left = signal(0);
  protected readonly top = signal(0);
  protected readonly failed = signal(false);
  private readonly given = signal<{ permissions: Permissions; groups: Principal[] } | null>(null);
  protected readonly label = computed(() => {
    this.i18n.version();
    return this.i18n.t("Sharing.For", { name: title(this.resource(), this.i18n.t("Common.Untitled")) });
  });
  /** Everyone first, then the groups and then the people, each by name, or null while they are read. */
  protected readonly rows = computed((): SharedRow[] | null => {
    this.i18n.version();
    const given = this.given();
    if (!given) return null;
    const grants = grantsGiven(given.permissions, given.groups);
    const name = (principal: Principal) => principalName(principal, this.i18n);
    const emails = emailsForSharedNames(
      grants.filter((grant) => grant.kind === "user").map((grant) => grant.node),
      name,
    );
    const reach = (grant: (typeof grants)[number]) =>
      grant.kind === "user" ? 2 : grant.node.specialGroup ? 0 : 1;
    const order = new Intl.Collator(this.i18n.locale(undefined), { numeric: true });
    return grants
      .sort((a, b) => reach(a) - reach(b) || order.compare(name(a.node), name(b.node)))
      .map((grant) => ({
        id: grant.node["@id"],
        name: name(grant.node),
        email: emails.get(grant.node["@id"]) ?? "",
        role: roleName(grant.role, this.i18n),
        isGroup: grant.kind === "group",
      }));
  });
  protected readonly named = computed(() => (this.rows() ?? []).slice(0, namedAtMost));

  constructor() {
    inject(DestroyRef).onDestroy(() => this.open.abort());
  }

  ngOnInit() {
    const early = this.early ?? [];
    this.early = null;
    for (const act of early) act();
    if (this.open.signal.aborted) return;
    const listening = { capture: true, signal: this.open.signal };
    const elsewhere = (event: Event) => {
      const target = event.target as Node;
      if (!this.host.nativeElement.contains(target) && !this.mark().contains(target)) this.close(false);
    };
    // Rows and dialogs keep their clicks from the document, so they are seen on the way down to them.
    document.addEventListener("click", elsewhere, listening);
    document.addEventListener("scroll", elsewhere, listening);
    this.place(() => this.host.nativeElement.focus({ preventScroll: true }));
    void this.load();
  }

  private async load() {
    const { signal } = this.open;
    const resource = this.resource();
    const invalid = this.i18n.t("Permissions.InvalidResponse");
    try {
      const [permissions, groups] = await Promise.all([
        this.api.request<Permissions>(
          this.api.path(resource) + "/permissions",
          "GET",
          undefined,
          undefined,
          signal,
        ),
        // The permissions leave out which group is everyone. The group list says so.
        principalPages<{ groups: Principal[] }>(
          this.api,
          groupDirectory(this.api.config),
          "groups",
          invalid,
          signal,
        ),
      ]);
      if (signal.aborted) return;
      const directory = groups.data?.groups;
      if (!uniquePrincipals(directory) || !validPermissions(permissions.data, directory))
        throw new Error(invalid);
      this.given.set({ permissions: permissions.data, groups: listedGroups(directory) });
    } catch {
      if (signal.aborted) return;
      this.failed.set(true);
    }
    this.place();
  }

  /** Stand below the mark, or above it where the window has room only there, once the content is drawn. */
  private place(then?: () => void) {
    afterNextRender(
      () => {
        const mark = this.mark().getBoundingClientRect();
        const { width, height } = this.host.nativeElement.getBoundingClientRect();
        const style = getComputedStyle(this.host.nativeElement);
        const space = (name: string) => parseFloat(style.getPropertyValue(name)) || 0;
        const gap = space("--cedar-space-1"),
          inset = space("--cedar-space-2");
        const below = mark.bottom + gap,
          // The mark can stand beneath the item's name, which this leaves in view.
          above = (this.mark().closest(".explorer-title") ?? this.mark()).getBoundingClientRect().top - gap - height,
          lowest = window.innerHeight - height - inset;
        this.left.set(Math.max(inset, Math.min(mark.left - gap, window.innerWidth - width - inset)));
        this.top.set(below <= lowest ? below : above >= inset ? above : Math.max(inset, lowest));
        then?.();
      },
      { injector: this.injector },
    );
  }

  /**
   * Tab goes on from the mark, since the pop-up stands beside it and comes last in the page. Going back
   * stops at the mark. Safari may take Option with either.
   */
  protected leaveByTab(event: KeyboardEvent) {
    if (event.key !== "Tab" || (!event.shiftKey && event.target === this.host.nativeElement)) return;
    this.mark().focus();
    if (event.shiftKey) event.preventDefault();
  }

  protected focusLeft(event: FocusEvent) {
    if (this.early) return void this.early.push(() => this.focusLeft(event));
    if (focusLeaves(event, this.host.nativeElement, this.mark())) this.close(false);
  }

  /** Close, and give focus back to the mark when `refocus` asks or when focus would be lost with this. */
  protected close(refocus: boolean) {
    if (this.early) return void this.early.push(() => this.close(refocus));
    if (this.open.signal.aborted) return;
    this.open.abort();
    if (refocus || this.host.nativeElement.contains(document.activeElement))
      this.mark().focus({ preventScroll: true });
    this.closed.emit();
  }
}
