import { deferred } from "../testing/deferred";
import { defined } from "../testing/defined";
import { instance } from "../testing/instance";
import { jsonObject } from "../testing/json-object";
import { testConfig } from "../testing/config";
import { TestBed } from "@angular/core/testing";
import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from "vitest";
import { Backend, HttpError, failureText, refusedRead } from "./backend.service";
import { I18n } from "./i18n";
import { ServerText } from "./server-text";
import { uncertainWrite } from "./write-failure";
/** The options of one `fetch` call that `fetcher` recorded. */
const options = (fetcher: Mock<typeof fetch>, call: number): RequestInit =>
  defined(defined(fetcher.mock.calls[call], `fetch call ${call}`)[1], `options of fetch call ${call}`);
/** The headers of one `fetch` call, which Workspace sends as a plain object. */
const headers = (fetcher: Mock<typeof fetch>, call: number) =>
  jsonObject(options(fetcher, call).headers, `headers of fetch call ${call}`);
const config = testConfig({
  resourceRestAPI: "https://resource.example",
  userRestAPI: "https://user.example",
  groupRestAPI: "https://group.example",
});
describe("Authorized backend", () => {
  let api: Backend;
  let fetcher: Mock<typeof fetch>;
  let renew: Mock<(seconds: number, ok: () => void, fail: () => void) => void>;
  beforeEach(() => {
    api = TestBed.runInInjectionContext(() => new Backend());
    api.config = config;
    // A forced refresh, as after a 401, issues a new token; any other leaves the current one.
    let token = "first-token";
    renew = vi.fn((seconds, ok) => {
      if (seconds === -1) token = "refreshed-token";
      ok();
    });
    Object.assign(api, {
      auth: { refreshToken: renew, getToken: () => token },
    });
    fetcher = vi.fn<typeof fetch>();
    vi.stubGlobal("fetch", fetcher);
  });
  afterEach(() => vi.unstubAllGlobals());
  it("does not start a report fetch after navigation aborts a pending token refresh", async () => {
    let refreshed: (() => void) | undefined;
    renew.mockImplementation((_seconds: number, ok: () => void) => { refreshed = ok; });
    const controller = new AbortController();
    const pending = api.report({ "@id": "id", resourceType: "template" }, controller.signal);
    controller.abort();
    defined(refreshed, "token refresh callback")();
    await expect(pending).rejects.toMatchObject({ name: "AbortError" });
    expect(fetcher).not.toHaveBeenCalled();
  });
  it("cancels a report already in flight without suppressing unrelated network failures", async () => {
    const controller = new AbortController();
    fetcher.mockImplementation((_url, init) => new Promise((_resolve, reject) => {
      const signal = instance(init?.signal, AbortSignal, "request signal");
      signal.addEventListener("abort", () => reject(signal.reason), { once: true });
    }));
    const pending = api.report({ "@id": "id", resourceType: "template" }, controller.signal);
    await vi.waitFor(() => expect(fetcher).toHaveBeenCalledOnce());
    controller.abort();
    await expect(pending).rejects.toMatchObject({ name: "AbortError" });
    fetcher.mockRejectedValue(new TypeError("CORS failure"));
    await expect(api.report({ "@id": "id", resourceType: "template" })).rejects.toMatchObject({ status: 0 });
  });
  it("fails as unreachable when the connection drops before the body arrives", async () => {
    const body = new ReadableStream({ start: (controller) => controller.error(new TypeError("network error")) });
    fetcher.mockResolvedValue(new Response(body, { status: 200 }));
    const failure = await api.request("/templates/id").catch((e: unknown) => e);
    expect(failure).toBeInstanceOf(HttpError);
    expect(failure).toMatchObject({ status: 0, message: api["i18n"].t("Errors.Unreachable") });
  });
  it("propagates AbortError when cancelled while reading the response body", async () => {
    const controller = new AbortController();
    const body = new ReadableStream({
      start(stream) {
        controller.signal.addEventListener("abort", () => stream.error(controller.signal.reason), { once: true });
      },
    });
    fetcher.mockResolvedValue(new Response(body, { status: 200 }));
    const pending = api.request("/templates/id", "GET", undefined, undefined, controller.signal);
    await vi.waitFor(() => expect(fetcher).toHaveBeenCalledOnce());
    controller.abort();
    await expect(pending).rejects.toMatchObject({ name: "AbortError" });
  });
  it("preserves source numbers from the HTTP response through the next write", async () => {
    const source = '{"N":9007199254740993,"D":0.10000000000000001}';
    fetcher.mockImplementation(() => Promise.resolve(new Response(source)));
    const loaded = await api.request("/template-instances/id");
    await api.request("/template-instances/id", "PUT", loaded.data, '"1"');
    expect(options(fetcher, 1).body).toBe(source);
    fetcher.mockResolvedValue(new Response('{"a":1,"\\u0061":2}'));
    await expect(api.request("/template-instances/id")).rejects.toThrow();
  });
  it("sends the original ETag and returns the next revision", async () => {
    fetcher.mockResolvedValue(
      new Response("{}", { headers: { ETag: '"next"' } }),
    );
    const result = await api.request(
      "/templates/id",
      "PATCH",
      { "@id": "id" },
      '"original"',
    );
    expect(headers(fetcher, 0)["If-Match"]).toBe('"original"');
    expect(result.etag).toBe('"next"');
  });
  it("ignores weak and blank ETags on reads and writes", async () => {
    fetcher.mockResolvedValue(
      new Response("{}", { headers: { ETag: 'W/"weak"' } }),
    );
    const weak = await api.request("/templates/id", "PUT", {}, 'W/"weak"');
    expect(headers(fetcher, 0)["If-Match"]).toBeUndefined();
    expect(weak.etag).toBeNull();
    fetcher.mockResolvedValue(new Response("{}", { headers: { ETag: "   " } }));
    const blank = await api.request("/templates/id", "PUT", {}, "   ");
    expect(headers(fetcher, 1)["If-Match"]).toBeUndefined();
    expect(blank.etag).toBeNull();
  });
  it("does not silently retry conflicting writes", async () => {
    fetcher.mockResolvedValue(new Response("", { status: 412 }));
    await expect(
      api.request("/folders/id", "PUT", {}, '"stale"'),
    ).rejects.toThrow("This item changed since it was read");
    expect(fetcher).toHaveBeenCalledTimes(1);
  });
  it("distinguishes deletion conflicts from concurrent updates", async () => {
    fetcher.mockResolvedValue(
      new Response(
        JSON.stringify({ message: "The artifact no longer exists" }),
        { status: 412 },
      ),
    );
    await expect(
      api.request("/template-instances/id", "PUT", {}, '"loaded"'),
    ).rejects.toThrow("This item no longer exists.");
    expect(fetcher).toHaveBeenCalledTimes(1);
  });
  it("refreshes once on 401 and keeps the conditional request", async () => {
    fetcher
      .mockResolvedValueOnce(new Response("", { status: 401 }))
      .mockResolvedValueOnce(new Response("{}"));
    await api.request("/folders/id", "PUT", {}, '"etag"');
    expect(renew).toHaveBeenCalledWith(
      -1,
      expect.any(Function),
      expect.any(Function),
    );
    expect(headers(fetcher, 1)["If-Match"]).toBe('"etag"');
    // The retry carries the token the refresh issued, not the one the server refused.
    expect(headers(fetcher, 0)["Authorization"]).toBe("Bearer first-token");
    expect(headers(fetcher, 1)["Authorization"]).toBe("Bearer refreshed-token");
  });
  it("forces a refresh after a refusal even while an ordinary one is under way", async () => {
    const standard = defined(renew.getMockImplementation(), "token refresh");
    let ordinary: (() => void) | undefined;
    renew.mockImplementation((seconds, ok, fail) => {
      // The second request's ordinary refresh is still under way when the first is refused.
      if (renew.mock.calls.length === 2) ordinary = () => standard(seconds, ok, fail);
      else standard(seconds, ok, fail);
    });
    const refused = deferred<Response>();
    fetcher
      .mockReturnValueOnce(refused.promise)
      .mockImplementation(() => Promise.resolve(new Response("{}")));
    const first = api.request("/folders/first");
    await vi.waitFor(() => expect(fetcher).toHaveBeenCalledOnce());
    const second = api.request("/folders/second");
    refused.resolve(new Response("", { status: 401 }));
    await vi.waitFor(() => expect(ordinary).toBeDefined());
    defined(ordinary, "ordinary refresh")();
    await Promise.all([first, second]);
    expect(renew.mock.calls.map(([seconds]) => seconds)).toEqual([30, 30, -1]);
    const sent = fetcher.mock.calls.map(([url]) => String(url));
    const retry = sent.lastIndexOf("https://resource.example/folders/first");
    expect(retry).toBeGreaterThan(sent.indexOf("https://resource.example/folders/first"));
    expect(headers(fetcher, retry)["Authorization"]).toBe("Bearer refreshed-token");
  });
  for (const afterRefusal of [false, true])
    it(`an expired session is a confirmed refusal, after server refusal=${afterRefusal}`, async () => {
      renew.mockImplementation((seconds, ok, fail) => {
        if (afterRefusal && seconds !== -1) ok();
        else fail();
      });
      fetcher.mockResolvedValue(new Response("", { status: 401 }));
      const error = await api.request("/template-instances", "POST", {}).catch((e: unknown) => e);
      expect(error).toMatchObject({status: 401});
      expect(uncertainWrite(error)).toBe(false);
      expect(fetcher).toHaveBeenCalledTimes(afterRefusal ? 1 : 0);
    });
  it("rejects artifact-provided external destinations before sending credentials", async () => {
    await expect(api.request("https://untrusted.example/data")).rejects.toThrow(
      "Untrusted",
    );
    expect(fetcher).not.toHaveBeenCalled();
  });
  // A destination is trusted only when its origin is one of the configured bases exactly: a host
  // that merely begins with a trusted one, another port or a plain-HTTP scheme is not.
  for (const base of [config.resourceRestAPI, config.userRestAPI, config.groupRestAPI]) {
    const { host } = new URL(base);
    for (const destination of [
      `https://${host}.evil.test/data`,
      `https://${host}@evil.test/data`,
      `https://${host}:8443/data`,
      `http://${host}/data`,
    ])
      it(`sends no credentials to ${destination}`, async () => {
        await expect(api.request(destination)).rejects.toThrow("Untrusted");
        expect(fetcher).not.toHaveBeenCalled();
      });
    it(`sends credentials to ${base} itself`, async () => {
      fetcher.mockResolvedValue(new Response("{}"));
      await api.request(base + "/data");
      expect(headers(fetcher, 0)["Authorization"]).toBe("Bearer first-token");
    });
  }
  it("notes a server's own message, which it writes in English, and not a message of Workspace's", async () => {
    const serverText = TestBed.inject(ServerText);
    fetcher.mockResolvedValue(
      new Response(JSON.stringify({ message: "Neo4j is unavailable" }), { status: 503 }),
    );
    await expect(api.request("/folders/id")).rejects.toThrow("Neo4j is unavailable");
    expect(serverText.wrote("Neo4j is unavailable")).toBe(true);
    fetcher.mockResolvedValue(new Response("", { status: 503 }));
    await expect(api.request("/folders/id")).rejects.toThrow("Request failed (503).");
    expect(serverText.wrote("Request failed (503).")).toBe(false);
  });
  it("preserves the error key for feature-specific localisation", async () => {
    fetcher.mockResolvedValue(
      new Response(
        JSON.stringify({
          status: "FORBIDDEN",
          statusCode: 403,
          errorKey: "folderCanNotBeDeleted",
          message: "Only the owner",
          objects: {},
        }),
        { status: 403 },
      ),
    );
    await expect(api.request("/folders/id/deletion")).rejects.toMatchObject({
      status: 403,
      code: "folderCanNotBeDeleted",
      objects: {},
    });
  });
  it("reads the error key of the shared error body, not a code beside it", async () => {
    fetcher.mockResolvedValue(
      new Response(
        JSON.stringify({
          code: "FOLDER_DELETE_NOT_OWNER",
          errorKey: "folderCanNotBeDeleted",
        }),
        { status: 403 },
      ),
    );
    await expect(api.request("/folders/id/deletion")).rejects.toMatchObject({
      code: "folderCanNotBeDeleted",
    });
    fetcher.mockResolvedValue(
      new Response(JSON.stringify({ code: "FOLDER_DELETE_NOT_OWNER" }), {
        status: 403,
      }),
    );
    const bare = instance(await api.request("/folders/id/deletion").catch((e: unknown) => e), HttpError, "refusal");
    expect(bare.code).toBeUndefined();
  });
  it("keeps the structured objects a refusal carries", async () => {
    const outcome = {
      status: "blocked",
      deleted: { folder: 0, template: 0, element: 0, field: 0, instance: 0 },
      remaining: 3,
      message: "The folder cannot be deleted. Review the blockers.",
      code: "FOLDER_DELETE_BLOCKED",
    };
    fetcher.mockResolvedValue(
      new Response(
        JSON.stringify({
          status: "CONFLICT",
          statusCode: 409,
          errorKey: "folderCanNotBeDeleted",
          message: outcome.message,
          objects: { outcome },
        }),
        { status: 409 },
      ),
    );
    await expect(
      api.request("/folders/id/deletion", "POST", { token: "t" }),
    ).rejects.toMatchObject({ status: 409, objects: { outcome } });
    for (const objects of [undefined, null, [outcome], "outcome"]) {
      fetcher.mockResolvedValue(
        new Response(JSON.stringify({ errorKey: "x", objects }), {
          status: 409,
        }),
      );
      const error = instance(await api.request("/folders/id/deletion").catch((e: unknown) => e), HttpError, "refusal");
      expect(error.objects).toEqual({});
    }
  });
  it("accepts empty successful deletion responses", async () => {
    fetcher.mockResolvedValue(new Response(null, { status: 204 }));
    expect((await api.request("/folders/id", "DELETE")).data).toBeUndefined();
  });
  for (const envelope of ["objects", "direct"])
    it(`preserves ${envelope} server validation findings`, async () => {
      const validationReport = {
        errors: [{ message: "Invalid IRI", location: "/Child/2/Link/@id" }],
        warnings: [],
      };
      fetcher.mockResolvedValue(
        new Response(
          JSON.stringify({
            errorKey: "invalidData",
            message: "Validation failed",
            ...(envelope === "objects"
              ? { objects: { validationReport } }
              : { validationReport }),
          }),
          { status: 400 },
        ),
      );
      await expect(
        api.request("/template-instances/id", "PUT", {}, '"one"'),
      ).rejects.toMatchObject({
        status: 400,
        code: "invalidData",
        validationReport,
      });
      expect(fetcher).toHaveBeenCalledTimes(1);
    });
});

describe("Backend failure classification", () => {
  it("counts only an HTTP 403 as a refused read", () => {
    expect(refusedRead(new HttpError(403, "Forbidden"))).toBe(true);
    expect(refusedRead(new HttpError(404, "Not found"))).toBe(false);
    expect(refusedRead({ status: 403 })).toBe(false);
  });
  it("tells an editor that keeps edits why a conditional write failed, and anything else what happened", () => {
    const i18n = TestBed.inject(I18n);
    const changed = new HttpError(412, "Changed");
    const deleted = new HttpError(412, "Deleted", undefined, undefined, true);
    expect(failureText(changed, i18n, true)).toBe(i18n.t("Errors.ChangedEditsKept"));
    expect(failureText(deleted, i18n, true)).toBe(i18n.t("Errors.DeletedEditsKept"));
    expect(failureText(changed, i18n)).toBe("Changed");
    expect(failureText(new HttpError(409, "Conflict"), i18n, true)).toBe("Conflict");
    expect(failureText(Object.assign(new Error("Plain"), { status: 412 }), i18n, true)).toBe("Plain");
    expect(failureText("text", i18n, true)).toBe("text");
    const refused = (code?: string) => new HttpError(403, "You do not have the required capability on the artifact", code);
    for (const code of ["noReadAccessToArtifact", "noReadAccessToResource"])
      expect(failureText(refused(code), i18n)).toBe(i18n.t("Errors.ItemAccessDenied"));
    expect(failureText(refused("noReadAccessToFolder"), i18n)).toBe(i18n.t("Errors.FolderAccessDenied"));
    expect(failureText(refused("noWriteAccessToArtifact"), i18n)).toBe(refused().message);
  });
});

describe("Backend identities and requests", () => {
  let api: Backend;
  let fetcher: Mock<typeof fetch>;
  const login = vi.fn();
  beforeEach(() => {
    api = TestBed.runInInjectionContext(() => new Backend());
    api.config = { ...config, resourceRestAPI: "https://resource.example/", userRestAPI: "https://user.example/" };
    login.mockReset();
    Object.assign(api, {
      auth: {
        refreshToken: (_seconds: number, ok: () => void) => ok(),
        getToken: () => "token",
        getParsedToken: () => ({ sub: "user one", email: "one@example.org" }),
        doLogin: login,
      },
    });
    fetcher = vi.fn<typeof fetch>(async () => new Response("{}"));
    vi.stubGlobal("fetch", fetcher);
  });
  afterEach(() => vi.unstubAllGlobals());
  const sent = (call = 0) => ({ url: defined(fetcher.mock.calls[call], `fetch call ${call}`)[0], ...options(fetcher, call) });

  it("reads the user's identity from the token", () => {
    expect(api.userId).toBe("user one");
    expect(api.email).toBe("one@example.org");
    expect(api.userPath).toBe("https://user.example/users/user%20one");
    Object.assign(api, { auth: { getParsedToken: () => ({ sub: "two" }) } });
    expect(api.email).toBe("");
  });
  it("signs in through the identity provider", () => {
    api.signIn();
    expect(login).toHaveBeenCalledOnce();
  });
  it("allows monitoring only with the monitoring permission", () => {
    expect(api.monitoringAllowed).toBeFalsy();
    api.profile = { homeFolderId: "home" };
    expect(api.monitoringAllowed).toBeFalsy();
    api.profile = { homeFolderId: "home", permissions: ["permission_monitor_read"] };
    expect(api.monitoringAllowed).toBe(true);
  });
  it("sends a read to the resource API with JSON headers and no body headers", async () => {
    await api.request("/folders/f");
    expect(sent()).toMatchObject({ url: "https://resource.example/folders/f", method: "GET", body: undefined });
    // Vitest types a matcher as `any`, so the spec holds it as `unknown` before placing it in an object.
    const session: unknown = expect.any(String);
    expect(sent().headers).toEqual({
      Authorization: "Bearer token",
      Accept: "application/json",
      "CEDAR-Client-Session-Id": session,
    });
  });
  it("marks a body as JSON and sends a revision only when there is one", async () => {
    await api.request("/folders/f", "PUT", { a: 1 });
    expect(headers(fetcher, 0)["Content-Type"]).toBe("application/json");
    expect(sent().headers).not.toHaveProperty("If-Match");
    expect(sent().body).toBe('{"a":1}');
    await api.request("/folders/f", "PUT", { a: 1 }, null);
    expect(sent(1).headers).not.toHaveProperty("If-Match");
  });
  it.each([
    ["/templates/t/publication", "application/json"],
    ["/templates/t/version", "application/json"],
    ["/templates/t", "application/merge-patch+json"],
  ])("sends a PATCH of %s as %s with its revision", async (path, type) => {
    await api.request(path, "PATCH", { newVersion: "1.1.0" }, '"revision"');
    expect(sent()).toMatchObject({
      url: "https://resource.example" + path,
      method: "PATCH",
      body: '{"newVersion":"1.1.0"}',
    });
    expect(headers(fetcher, 0)).toMatchObject({ "Content-Type": type, "If-Match": '"revision"' });
  });
  it("gives up after one refreshed retry is refused", async () => {
    const refresh = vi.fn((_seconds: number, ok: () => void) => ok());
    api["auth"].refreshToken = refresh;
    fetcher.mockImplementation(async () => new Response("", { status: 401 }));
    await expect(api.request("/folders/f")).rejects.toMatchObject({ status: 401 });
    expect(fetcher).toHaveBeenCalledTimes(2);
    expect(refresh.mock.calls.map(([seconds]) => seconds)).toEqual([30, -1]);
  });
  it("falls back to silent cross-tab SSO check when token refresh fails", async () => {
    let token = "expired-token";
    const checkSso = vi.fn((ok: () => void) => {
      token = "sso-restored-token";
      ok();
    });
    Object.assign(api, {
      auth: {
        refreshToken: vi.fn((_s: number, _ok: () => void, fail: () => void) => fail()),
        checkSso,
        getToken: () => token,
      },
    });
    fetcher.mockResolvedValue(new Response(JSON.stringify({ ok: true })));
    await expect(api.request("/folders/f")).resolves.toMatchObject({ data: { ok: true } });
    expect(checkSso).toHaveBeenCalledOnce();
    expect(headers(fetcher, 0)["Authorization"]).toBe("Bearer sso-restored-token");
  });
  it("reports session expired when both refresh and silent SSO check fail", async () => {
    const checkSso = vi.fn((_ok: () => void, fail: () => void) => fail());
    Object.assign(api, {
      auth: {
        refreshToken: vi.fn((_s: number, _ok: () => void, fail: () => void) => fail()),
        checkSso,
        getToken: () => "expired-token",
      },
    });
    await expect(api.request("/folders/f")).rejects.toMatchObject({ status: 401 });
    expect(checkSso).toHaveBeenCalledOnce();
    expect(fetcher).not.toHaveBeenCalled();
  });
  it("reads a refusal's message from its error field and keeps only a text error key", async () => {
    const serverText = TestBed.inject(ServerText);
    fetcher.mockResolvedValue(
      new Response(JSON.stringify({ error: "Bad input", errorKey: 7 }), { status: 400 }),
    );
    const error = await api.request("/folders/f").catch((e: unknown) => e);
    expect(error).toMatchObject({ status: 400, message: "Bad input", code: undefined, deleted: false });
    expect(serverText.wrote("Bad input")).toBe(true);
  });
  it("reports a refusal without a message by its status", async () => {
    for (const body of ["not json", "{}"]) {
      fetcher.mockResolvedValue(new Response(body, { status: 502 }));
      await expect(api.request("/folders/f")).rejects.toMatchObject({
        status: 502,
        message: "Request failed (502).",
      });
    }
  });
  it("addresses a resource by its collection and identity", async () => {
    const id = "https://repo.example/templates/t";
    expect(api.path({ "@id": id, resourceType: "template" })).toBe("/templates/" + encodeURIComponent(id));
    await api.report({ "@id": id, resourceType: "template" });
    await api.report({ "@id": id, resourceType: "folder" });
    await api.snapshot({ "@id": id, resourceType: "element" });
    await api.snapshot({ "@id": id, resourceType: "element" }, true);
    await api.snapshot({ "@id": id, resourceType: "folder" });
    const enc = encodeURIComponent(id);
    expect(fetcher.mock.calls.map(([url, init]) => [url, init?.method])).toEqual([
      [`https://resource.example/templates/${enc}/report`, "GET"],
      [`https://resource.example/folders/${enc}`, "GET"],
      [`https://resource.example/template-elements/${enc}/details`, "GET"],
      [`https://resource.example/template-elements/${enc}`, "GET"],
      [`https://resource.example/folders/${enc}`, "GET"],
    ]);
  });
});

describe("Backend sign-in", () => {
  afterEach(() => vi.unstubAllGlobals());
  const keycloak = (authenticated: boolean, login = vi.fn()) =>
    class {
      initUserHandler(ok: (value: boolean) => void) {
        ok(authenticated);
      }
      refreshToken(_seconds: number, ok: () => void) {
        ok();
      }
      getToken() {
        return "token";
      }
      getParsedToken() {
        return { sub: "me" };
      }
      doLogin = login;
    };
  it("reads the configuration uncached and names its absence", async () => {
    const fetcher = vi.fn(async () => new Response("", { status: 404 }));
    vi.stubGlobal("fetch", fetcher);
    vi.stubGlobal("KeycloakUserHandler", keycloak(true));
    const api = TestBed.runInInjectionContext(() => new Backend());
    await expect(api.init()).rejects.toThrow("Unable to load workspace configuration.");
    expect(fetcher).toHaveBeenCalledWith("/config/url-service.conf.json", { cache: "no-store" });
  });
  it("sends a signed-out user to sign in without reading the profile", async () => {
    const login = vi.fn();
    const fetcher = vi.fn(async () => Response.json(config));
    vi.stubGlobal("fetch", fetcher);
    vi.stubGlobal("KeycloakUserHandler", keycloak(false, login));
    const api = TestBed.runInInjectionContext(() => new Backend());
    await expect(api.init()).resolves.toBe(false);
    expect(login).toHaveBeenCalledOnce();
    expect(fetcher).toHaveBeenCalledTimes(1);
  });
});
