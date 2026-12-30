import { JsonSourcePolicy, parseJson } from "./json-policy";
import { forgetListing } from "./listing-return";
import { record } from "./access-validation";
import { resourcePathId } from "./resource-address";
import type { UserProfile } from "./account-types";
import { Injectable, inject } from "@angular/core";
import { I18n } from "./i18n";
import { ServerText } from "./server-text";
import { Config, Resource, collections } from "./resource";
import { useDeploymentApi } from "./resource-address";
interface Auth {
  initUserHandler(ok: (authenticated: boolean) => void, fail: (error?: unknown) => void): void;
  refreshToken(seconds: number, ok: () => void, fail: () => void): void;
  checkSso?(ok: () => void, fail: () => void): void;
  getToken(): string;
  getParsedToken(): {
    sub: string;
    email?: string;
    realm_access?: { roles: string[] };
  };
  doLogin(): void;
  doLogout(options?: object): void | Promise<void>;
}
declare global {
  interface Window {
    KeycloakUserHandler: new () => Auth;
    makeOpenEnabled?: boolean;
  }
}
export function strongEtag(value: string | null | undefined): string | null {
  const trimmed = value?.trim();
  if (!trimmed || /^W\//i.test(trimmed)) return null;
  return trimmed;
}
export class HttpError extends Error {
  constructor(
    readonly status: number,
    message: string,
    readonly code?: string,
    readonly validationReport?: unknown,
    /** For a 412, whether the item is gone rather than changed. */
    readonly deleted = false,
    /** The structured values the error body carries, such as the outcome of a refused deletion. */
    readonly objects: Readonly<Record<string, unknown>> = {},
    /** The server's finer error reason key (e.g. definitionWritesDisabled, valueConstraintBinding). */
    readonly reason?: string,
    /** The values the refusal is about, such as how many subcategories keep a category. */
    readonly parameters: Readonly<Record<string, unknown>> = {},
  ) {
    super(message);
  }
}
/** Whether a request was refused because the user may not read what it asked for. */
export const refusedRead = (error: unknown): boolean =>
  error instanceof HttpError && error.status === 403;
/** Whether the server refused a read because the person may not see what it asked for. */
export const refusedForAccess = (error: unknown): error is HttpError =>
  error instanceof HttpError && error.status === 403 && /^noReadAccessTo/.test(error.code ?? "");
/**
 * What to tell a person about a failed request. The transport's text says what happened. A conflict
 * met by an editor that keeps the person's edits on screen also says so, which only that editor
 * knows; an action that holds no edits, such as a move or a delete, says only what happened. The server
 * refuses to show an item in the terms of its permissions, so that is said in the page's language instead.
 */
export function failureText(
  error: unknown,
  i18n: Pick<I18n, "t">,
  keepsEdits = false,
): string {
  if (keepsEdits && error instanceof HttpError && error.status === 412)
    return i18n.t(
      error.deleted ? "Errors.DeletedEditsKept" : "Errors.ChangedEditsKept",
    );
  if (refusedForAccess(error))
    return i18n.t(error.code === "noReadAccessToFolder" ? "Errors.FolderAccessDenied" : "Errors.ItemAccessDenied");
  return error instanceof Error ? error.message : String(error);
}
export interface Reply<T> {
  data: T;
  etag: string | null;
}
@Injectable({ providedIn: "root" })
export class Backend {
  config!: Config;
  profile!: UserProfile;
  private readonly i18n = inject(I18n);
  private readonly serverText = inject(ServerText);
  get userId() {
    return this.auth.getParsedToken().sub;
  }
  signIn() {
    this.auth.doLogin();
  }
  get email() {
    return this.auth.getParsedToken().email || "";
  }
  get userPath() {
    return (
      this.config.userRestAPI.replace(/\/$/, "") +
      "/users/" +
      encodeURIComponent(this.userId)
    );
  }
  private auth!: Auth;
  private refresh?: { forced: boolean; done: Promise<void> };
  private readonly session = crypto.randomUUID();
  // Every request is made under this signal. Signing out aborts it, so the requests under way end and
  // none starts for the account that is leaving. A sign-out that fails replaces it.
  private visit = new AbortController();
  // The browser can keep a page it leaves and show it again on Back, as it was: the signed-in page of
  // the account that is leaving. A page restored after its sign-out began loads afresh instead.
  private readonly restored = (event: PageTransitionEvent) => {
    if (event.persisted && this.visit.signal.aborted) location.reload();
  };
  private initialization?: Promise<boolean>;
  private authentication?: Promise<boolean>;
  private authenticate() {
    return (this.authentication ||= this.initializeAuth().catch((error) => {
      this.authentication = undefined;
      throw error;
    }));
  }
  init(): Promise<boolean> {
    // A visitor who is not signed in has been sent to sign in. The next call sends them again rather
    // than settling for this answer, in case that redirect did not happen.
    const initialization = (this.initialization ||= this.initialize().then(
      (ready) => {
        if (!ready && this.initialization === initialization) this.initialization = undefined;
        return ready;
      },
      (error) => {
        if (this.initialization === initialization) this.initialization = undefined;
        throw error;
      },
    ));
    return initialization;
  }
  private async initializeAuth() {
    const response = await fetch("/config/url-service.conf.json", {
      cache: "no-store",
    });
    const unavailable = () => new Error(this.i18n.t("Errors.ConfigurationUnavailable"));
    if (!response.ok) throw unavailable();
    // A body cut short or unreadable is as unavailable as a refused one.
    this.config = await response.json().catch(() => { throw unavailable(); });
    useDeploymentApi(this.config.resourceRestAPI);
    this.auth = new window.KeycloakUserHandler();
    const authenticated = await new Promise<boolean>((resolve, reject) =>
      this.auth.initUserHandler(resolve, (cause) =>
        reject(new Error(this.i18n.t("Errors.SignInFailed"), { cause })),
      ),
    );
    return authenticated;
  }
  private async initialize() {
    if (!(await this.authenticate())) {
      this.auth.doLogin();
      return false;
    }
    this.profile = (
      await this.request<typeof this.profile>(
        `${this.config.userRestAPI}/users/${encodeURIComponent(this.auth.getParsedToken().sub)}`,
      )
    ).data;
    return true;
  }
  /**
   * Sign out. Before the sign-out is sent, the profile forgets its API keys and every request under way
   * ends. A sign-out that fails leaves the person signed in, with the API keys not restored. A page
   * the browser restores after the sign-out began loads afresh.
   */
  async logout() {
    this.visit.abort();
    forgetListing();
    addEventListener("pageshow", this.restored);
    if (this.profile) this.profile.apiKeys = undefined;
    try {
      if (await this.authenticate()) {
        await this.auth.doLogout({ redirectUri: location.origin + "/" });
      } else {
        location.assign(location.origin + "/");
      }
    } catch (error) {
      this.visit = new AbortController();
      throw error;
    }
  }
  get monitoringAllowed() {
    return this.profile?.permissions?.includes("permission_monitor_read");
  }
  /**
   * Refresh the token if it expires within `seconds`. A negative value refreshes it whatever its
   * expiry, as after the server refused it. Requests share a refresh under way, except that a forced
   * refresh never settles for an ordinary one: that one may keep the token the server refused, so
   * the forced refresh starts once it ends.
   */
  private renew(seconds: number): Promise<void> {
    const forced = seconds < 0;
    const pending = this.refresh;
    if (pending && (pending.forced || !forced)) return pending.done;
    const start = () =>
      new Promise<void>((resolve, reject) => {
        const expired = () =>
          reject(new HttpError(401, this.i18n.t("Errors.SessionExpired")));
        this.auth.refreshToken(seconds, resolve, () => {
          if (typeof this.auth.checkSso === "function") {
            this.auth.checkSso(resolve, expired);
          } else {
            expired();
          }
        });
      });
    const entry = {
      forced,
      done: (pending ? pending.done.catch(() => undefined).then(start) : start()).finally(() => {
        if (this.refresh === entry) this.refresh = undefined;
      }),
    };
    this.refresh = entry;
    return entry.done;
  }
  async raw(
    path: string,
    method = "GET",
    body?: unknown,
    etag?: string | null,
    accept = "application/json",
    signal?: AbortSignal,
  ): Promise<Response> {
    const url = path.startsWith("/")
      ? this.config.resourceRestAPI.replace(/\/$/, "") + path
      : path;
    // Never send a bearer token to a URL supplied in an artifact or paging response.
    const allowed = [
      this.config.resourceRestAPI,
      this.config.userRestAPI,
      this.config.groupRestAPI,
    ].map((base) => new URL(base).origin);
    if (!allowed.includes(new URL(url).origin))
      throw new Error(this.i18n.t("Errors.UntrustedDestination"));
    const under = signal
      ? AbortSignal.any([signal, this.visit.signal])
      : this.visit.signal;
    under.throwIfAborted();
    await this.renew(30);
    for (let attempt = 0; attempt < 2; attempt++) {
      const headers: Record<string, string> = {
        Authorization: "Bearer " + this.auth.getToken(),
        Accept: accept,
        "CEDAR-Client-Session-Id": this.session,
      };
      if (body !== undefined) {
        const pathname = new URL(url).pathname;
        const mergePatch =
          method === "PATCH" &&
          !pathname.includes("/users/") &&
          !pathname.endsWith("/permissions") &&
          !pathname.endsWith("/publication") &&
          !pathname.endsWith("/version") &&
          !pathname.endsWith("/annotations");
        headers["Content-Type"] = mergePatch
          ? "application/merge-patch+json"
          : "application/json";
      }
      const tag = strongEtag(etag);
      if (tag) headers["If-Match"] = tag;
      under.throwIfAborted();
      let response: Response;
      try {
        response = await fetch(url, {
          method,
          headers,
          signal: under,
          body: body === undefined ? undefined : JsonSourcePolicy.stringify(body),
        });
      } catch {
        // An aborted request throws the reason it was aborted, not a report of an unreachable server.
        under.throwIfAborted();
        // No answer arrived. The browser's own wording, "Failed to fetch", is English whatever
        // language Workspace speaks, and says nothing a person can act on.
        throw new HttpError(0, this.i18n.t("Errors.Unreachable"));
      }
      if (response.status === 401) {
        if (attempt === 0) {
          await this.renew(-1);
          continue;
        }
        // Refused again with a fresh token: the session itself has ended.
        break;
      }
      if (!response.ok) {
        let message = "";
        let code: string | undefined;
        let reason: string | undefined;
        let validationReport: unknown;
        let objects: Record<string, unknown> = {};
        let parameters: Record<string, unknown> = {};
        try {
          const data = await response.json();
          message = data.message || data.error || "";
          if (typeof data.errorKey === "string") code = data.errorKey;
          if (typeof data.errorReasonKey === "string") reason = data.errorReasonKey;
          if (record(data.objects)) objects = data.objects;
          if (record(data.parameters)) parameters = data.parameters;
          validationReport =
            data.objects?.validationReport ?? data.validationReport;
        } catch {}
        if (response.status === 412) {
          const deleted = /no longer exists/i.test(message);
          throw new HttpError(
            412,
            this.i18n.t(deleted ? "Errors.ItemDeleted" : "Errors.ItemChanged"),
            code,
            undefined,
            deleted,
            objects,
            reason,
          );
        }
        // The server's own words are shown as it wrote them, and marked as its language wherever
        // they appear.
        if (message) this.serverText.record(message);
        throw new HttpError(
          response.status,
          message ||
            this.i18n.t("Errors.RequestFailed", { status: response.status }),
          code,
          validationReport,
          false,
          objects,
          reason,
          parameters,
        );
      }
      return response;
    }
    throw new HttpError(401, this.i18n.t("Errors.SessionExpired"));
  }
  async request<T>(
    path: string,
    method = "GET",
    body?: unknown,
    etag?: string | null,
    signal?: AbortSignal,
  ): Promise<Reply<T>> {
    const under = signal
      ? AbortSignal.any([signal, this.visit.signal])
      : this.visit.signal;
    const response = await this.raw(path, method, body, etag, "application/json", signal);
    let text: string;
    try {
      text = await response.text();
    } catch {
      under.throwIfAborted();
      // The connection dropped after the status arrived and before the body did.
      throw new HttpError(0, this.i18n.t("Errors.Unreachable"));
    }
    let data: T;
    try {
      data = text ? parseJson<T>(text) : (undefined as T);
    } catch {
      // A proxy's HTML page under a 200, or a body cut short, would otherwise surface as the
      // parser's own English complaint about an unexpected token.
      throw new HttpError(
        response.status,
        this.i18n.t("Errors.UnreadableResponse"),
      );
    }
    return { data, etag: strongEtag(response.headers.get("ETag")) };
  }
  path(r: Resource) {
    return (
      "/" +
      collections[r.resourceType] +
      "/" +
      encodeURIComponent(resourcePathId(r["@id"]))
    );
  }
  report(r: Resource, signal?: AbortSignal) {
    return this.request<Resource>(
      this.path(r) + (r.resourceType === "folder" ? "" : "/report"),
      "GET", undefined, undefined, signal,
    );
  }
  snapshot(r: Resource, content = false, signal?: AbortSignal) {
    return this.request<Resource>(
      this.path(r) + (r.resourceType === "folder" || content ? "" : "/details"),
      "GET",
      undefined,
      undefined,
      signal,
    );
  }
}
