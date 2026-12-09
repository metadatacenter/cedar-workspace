import { resourceSelector, resourcePathId } from "./resource-address";
import { RevisionCoordinator } from "./revision-coordinator";
import { record, nonempty } from "./access-validation";
import { validApiKeys, canChangeKey, acknowledgesKeys } from "./api-key-state";
import { Tooltip } from "./tooltip";
import { Icon } from "./icon";
import { Confirmation } from "./confirmation";
import {
  Component,
  ElementRef,
  Injector,
  OnInit,
  OnDestroy,
  inject,
  signal,
} from "@angular/core";
import { focusTakenFrom } from "./focus-return";
import { FormsModule } from "@angular/forms";
import { TranslatePipe } from "@ngx-translate/core";
import { Backend } from "./backend.service";
import { AccountShell } from "./account-shell";
import { ApiKey, UserProfile } from "./account-types";
import { I18n } from "./i18n";
import { NoticeRepeater } from "./notice-repeater";
/**
 * An account date in the viewer's locale. `locale` is left undefined for
 * English, which keeps the browser's default locale as before localization.
 */
export function displayAccountDate(
  value: string | number | number[] | undefined,
  locale?: string,
): string {
  if (value === undefined || value === null) return "";
  let date: Date;
  if (Array.isArray(value)) {
    const [year, month, day, hours, minutes, seconds] = value;
    if (year === undefined || month === undefined) return "";
    date = new Date(year, month - 1, day, hours || 0, minutes || 0, seconds || 0);
  } else date = new Date(value);
  return isNaN(date.getTime()) ? "" : date.toLocaleString(locale);
}
@Component({
  selector: "cedar-profile-page",
  imports: [Tooltip, FormsModule, AccountShell, Icon, TranslatePipe],
  templateUrl: "./profile.html",
  styleUrl: "./profile.scss",
})
export class Profile implements OnInit, OnDestroy {
  readonly confirmation = inject(Confirmation);
  readonly api = inject(Backend);
  private readonly i18n = inject(I18n);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef, {
    optional: true,
  });
  private readonly injector = inject(Injector);
  readonly coordinator = new RevisionCoordinator();
  readonly reloadRequired = this.coordinator.reloadRequired;
  readonly ready = signal(false);
  readonly loading = signal(true);
  private summaryAbort?: AbortController;
  ngOnDestroy() {
    this.summaryAbort?.abort();
    this.notices.cancel();
    this.coordinator.dispose();
    this.revealed.set(new Set());
  }
  readonly busy = signal(false);
  readonly error = signal("");
  readonly notice = signal("");
  /** Shows a repeated notice, such as a second "Copied.", again. */
  private readonly notices = new NoticeRepeater(this.notice);
  readonly keys = signal<ApiKey[]>([]);
  readonly revealed = signal(new Set<string>());
  profile!: UserProfile;
  description = "";
  memberSince = signal("");
  readonly date = (value: string | number | number[] | undefined) =>
    displayAccountDate(value, this.i18n.locale(undefined));
  async ngOnInit() {
    const operation = this.coordinator.read();
    if (!operation) return;
    this.loading.set(true);
    this.ready.set(false);
    this.error.set("");
    this.notices.cancel();
    this.notice.set("");
    this.revealed.set(new Set());
    try {
      if (!(await this.api.init()) || !operation.current()) return;
      const response = await this.api.request<UserProfile>(
        this.api.userPath,
        "GET",
        undefined,
        undefined,
        operation.signal,
      );
      if (!operation.current()) return;
      const profile = response.data;
      if (
        !record(profile) ||
        !nonempty(profile.homeFolderId) ||
        !validApiKeys(profile.apiKeys === undefined ? [] : profile.apiKeys)
      )
        throw new Error(this.i18n.t("Account.Profile.InvalidResponse"));
      this.profile = profile;
      this.keys.set(profile.apiKeys ?? []);
      this.api.profile.apiKeys = profile.apiKeys ?? [];
      this.ready.set(true);
      operation.finish();
      this.loading.set(false);
      try {
        this.summaryAbort?.abort();
        this.summaryAbort = new AbortController();
        const summary = await this.api.request<{ createdAt: string }>(
          this.api.userPath + "/summary",
          "GET",
          undefined,
          undefined,
          this.summaryAbort.signal,
        );
        if (operation.current())
          this.memberSince.set(this.date(summary.data?.createdAt));
      } catch {
        /* Account creation time is optional. */
      }
    } catch (e) {
      if (!operation.current()) return;
      operation.fail(e);
      this.error.set(e instanceof Error ? e.message : String(e));
    } finally {
      if (operation.current()) {
        if (this.coordinator.phase() === "read") operation.finish();
        this.loading.set(false);
      }
    }
  }
  // Each label is a translation key; an identifier is marked so the page sets it as it sets the API key.
  get fields(): { label: string; value: string; identifier: boolean }[] {
    const p = this.profile;
    const field = (label: string, value: string, identifier = false) => ({
      label,
      value,
      identifier,
    });
    return p
      ? [
          field("Account.Profile.FirstName", p.firstName || ""),
          field("Account.Profile.LastName", p.lastName || ""),
          field("Account.Profile.Email", p.email || this.api.email),
          field("Account.Profile.Uuid", this.api.userId, true),
          field("Account.Profile.Id", p["@id"] || "", true),
          field("Account.Profile.HomeFolderId", p.homeFolderId, true),
          field(
            "Account.Profile.EncodedHomeFolderId",
            encodeURIComponent(resourcePathId(p.homeFolderId)),
            true,
          ),
        ]
      : [];
  }
  toggle(key: ApiKey) {
    this.revealed.update((current) => {
      const next = new Set(current);
      next.has(key.id) ? next.delete(key.id) : next.add(key.id);
      return next;
    });
  }
  keyText(key: ApiKey) {
    return this.revealed().has(key.id) ? key.key : "••••••••••••••••••••";
  }
  canDelete(key: ApiKey) {
    return canChangeKey(this.keys(), "delete", key);
  }
  async copy(value: string) {
    const current = this.coordinator.checkpoint();
    try {
      await navigator.clipboard.writeText(value);
      if (current()) this.notices.show(this.i18n.t("Account.Profile.Copied"));
    } catch {
      if (current()) this.error.set(this.i18n.t("Account.Profile.CopyFailed"));
    }
  }
  async mutate(action: "create" | "regenerate" | "delete", key?: ApiKey) {
    if (
      !this.coordinator.active ||
      !this.ready() ||
      this.busy() ||
      this.loading() ||
      this.reloadRequired() ||
      !canChangeKey(this.keys(), action, key)
    )
      return;
    const decision = this.coordinator.checkpoint();
    const before = this.keys();
    if (
      action !== "create" &&
      (!key ||
        !(await this.confirmation.confirm(
          this.i18n.t(
            action === "delete"
              ? "Account.Profile.ConfirmDelete"
              : "Account.Profile.ConfirmRegenerate",
          ),
          "lock",
          action === "delete" ? "delete" : "",
        )))
    )
      return;
    if (
      !decision() ||
      this.keys() !== before ||
      !canChangeKey(this.keys(), action, key)
    )
      return;
    const operation = this.coordinator.write();
    if (!operation) return;
    const description = this.description;
    // Changing a key disables the key controls, and deleting one removes the row that had focus.
    const refocus = focusTakenFrom(this.host?.nativeElement, this.injector);
    this.busy.set(true);
    this.error.set("");
    this.notices.cancel();
    this.notice.set("");
    try {
      const path =
        this.api.userPath +
        "/api-keys" +
        (key
          ? "/" +
            encodeURIComponent(key.id) +
            (action === "regenerate" ? "/regenerate" : "")
          : "");
      const body =
        action === "create" && this.description.trim()
          ? { description: this.description.trim() }
          : {};
      const result = await this.api.request<{ apiKeys: ApiKey[] }>(
        path,
        action === "delete" ? "DELETE" : "POST",
        action === "delete" ? undefined : body,
      );
      if (!operation.current()) return;
      if (action === "delete") {
        const nextKeys = before.filter((k) => k.id !== key!.id);
        this.keys.set(nextKeys);
        this.api.profile.apiKeys = nextKeys;
      } else {
        if (
          !validApiKeys(result.data?.apiKeys) ||
          !acknowledgesKeys(before, result.data.apiKeys, action, key)
        )
          throw new Error(this.i18n.t("Account.Profile.InvalidResponse"));
        this.keys.set(result.data.apiKeys);
        this.api.profile.apiKeys = result.data.apiKeys;
      }
      this.revealed.set(new Set());
      if (action === "create" && this.description === description)
        this.description = "";
      operation.finish();
      this.notices.show(
        this.i18n.t(
          action === "create"
            ? "Account.Profile.KeyCreated"
            : action === "delete"
              ? "Account.Profile.KeyDeleted"
              : "Account.Profile.KeyRegenerated",
        ),
      );
    } catch (e) {
      if (!operation.current()) return;
      operation.fail(e);
      this.error.set(e instanceof Error ? e.message : String(e));
    } finally {
      if (operation.current()) {
        this.busy.set(false);
        refocus();
      }
    }
  }
  get examples(): readonly (readonly [key: string, command: string])[] {
    if (!this.profile) return [];
    const base = this.api.config.resourceRestAPI;
    const curl =
      new URL(base).hostname === "resource.metadatacenter.org"
        ? "curl"
        : "curl -k";
    const auth = ' -H "Authorization: apiKey <API_KEY>"';
    // The first item of each pair is a translation key.
    return [
      [
        "Account.Profile.Examples.HomeContents",
        `${curl} "${base}/folders/${encodeURIComponent(resourcePathId(this.profile.homeFolderId))}/contents"${auth}`,
      ],
      [
        "Account.Profile.Examples.Shared",
        `${curl} "${base}/search?sharing=shared-with-me"${auth}`,
      ],
      [
        "Account.Profile.Examples.Retrieve",
        `${curl} "${base}/templates/{TEMPLATE_ID}"${auth}`,
      ],
      [
        "Account.Profile.Examples.Create",
        `${curl} -X POST "${base}/templates?folder_id=${encodeURIComponent(resourceSelector(this.profile.homeFolderId))}"${auth} -H "Content-Type: application/json" -d @template.json`,
      ],
      [
        "Account.Profile.Examples.Update",
        `${curl} -X PUT "${base}/templates/{TEMPLATE_ID}"${auth} -H 'If-Match: "<ETAG>"' -H "Content-Type: application/json" -d @template.json`,
      ],
      [
        "Account.Profile.Examples.Instances",
        `${curl} "${base}/search?is_based_on={TEMPLATE_ID}"${auth}`,
      ],
    ];
  }
}
