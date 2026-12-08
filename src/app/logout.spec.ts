import { TestBed } from "@angular/core/testing";
import { afterEach, describe, it, expect, vi } from "vitest";
import { Backend } from "./backend.service";
import { Logout } from "./logout";
import { instance } from "../testing/instance";
describe("Logout", () => {
  const created: Backend[] = [];
  afterEach(() => {
    for (const api of created.splice(0)) removeEventListener("pageshow", api["restored"]);
    vi.unstubAllGlobals();
  });
  function setup(authenticated = true) {
    const logout = vi.fn().mockResolvedValue(undefined),
      login = vi.fn(),
      assign = vi.fn(),
      reload = vi.fn();
    vi.stubGlobal("location", { origin: "https://workspace.example", assign, reload });
    vi.stubGlobal(
      "KeycloakUserHandler",
      class {
        initUserHandler(ok: (authenticated: boolean) => void) {
          ok(authenticated);
        }
        doLogout = logout;
        doLogin = login;
        getParsedToken() {
          return { sub: "me" };
        }
        refreshToken(_n: number, ok: () => void) {
          ok();
        }
        getToken() {
          return "test";
        }
      },
    );
    const fetcher = vi
      .fn<typeof fetch>()
      .mockResolvedValue(
        new Response(
          JSON.stringify({
            userRestAPI: "https://user.example",
            resourceRestAPI: "https://resource.example",
            groupRestAPI: "https://group.example",
          }),
        ),
      );
    vi.stubGlobal("fetch", fetcher);
    const api = TestBed.runInInjectionContext(() => new Backend());
    created.push(api);
    return {
      api,
      logout,
      login,
      assign,
      reload,
      fetcher,
    };
  }
  it("signs out without fetching the user profile", async () => {
    const { api, logout, fetcher } = setup();
    await api.logout();
    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(logout).toHaveBeenCalledWith({
      redirectUri: "https://workspace.example/",
    });
  });
  it("returns an already signed-out visitor to the same origin without logging in", async () => {
    const { api, logout, login, assign } = setup(false);
    await api.logout();
    expect(login).not.toHaveBeenCalled();
    expect(logout).not.toHaveBeenCalled();
    expect(assign).toHaveBeenCalledWith("https://workspace.example/");
  });
  it("can sign out even if the profile request failed", async () => {
    const { api, fetcher, logout } = setup();
    fetcher
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            userRestAPI: "https://user.example",
            resourceRestAPI: "https://resource.example",
            groupRestAPI: "https://group.example",
          }),
        ),
      )
      .mockResolvedValueOnce(new Response("", { status: 503 }));
    await expect(api.init()).rejects.toThrow();
    await api.logout();
    expect(logout).toHaveBeenCalledTimes(1);
    expect(fetcher).toHaveBeenCalledTimes(2);
  });
  // Configuration loads; every other request waits for an answer until it is aborted.
  function serve(fetcher: ReturnType<typeof setup>["fetcher"]) {
    fetcher.mockImplementation((input, init) =>
      String(input).startsWith("/config/")
        ? Promise.resolve(
            new Response(
              JSON.stringify({
                userRestAPI: "https://user.example",
                resourceRestAPI: "https://resource.example",
                groupRestAPI: "https://group.example",
              }),
            ),
          )
        : new Promise((_resolve, reject) => {
            const signal = instance(init?.signal, AbortSignal, "request signal");
            signal.addEventListener("abort", () => reject(signal.reason), { once: true });
          }),
    );
  }
  it("keeps the drafts and dialog actions the tab kept, for the account that made them", async () => {
    const { api } = setup();
    sessionStorage.setItem("cedar.metadata.draft:[\"a\"]", "{}");
    sessionStorage.setItem("cedar.action.journal:[\"b\"]", "{}");
    try {
      await api.logout();
      expect(Object.keys(sessionStorage).sort()).toEqual([
        "cedar.action.journal:[\"b\"]",
        "cedar.metadata.draft:[\"a\"]",
      ]);
    } finally {
      sessionStorage.clear();
    }
  });
  it("ends the requests under way, sends no new one and forgets the API keys", async () => {
    const { api, fetcher, logout } = setup();
    serve(fetcher);
    await api["authenticate"]();
    api.profile = { homeFolderId: "home", apiKeys: [{ id: "k", key: "secret", enabled: true }] };
    const pending = api.request("/templates/a");
    await vi.waitFor(() => expect(fetcher).toHaveBeenCalledTimes(2));
    await api.logout();
    expect(logout).toHaveBeenCalledOnce();
    await expect(pending).rejects.toMatchObject({ name: "AbortError" });
    await expect(api.request("/templates/b")).rejects.toMatchObject({ name: "AbortError" });
    expect(fetcher).toHaveBeenCalledTimes(2);
    expect(api.profile.apiKeys).toBeUndefined();
  });
  it("lets requests start again after a sign-out that fails", async () => {
    const { api, fetcher, logout } = setup();
    serve(fetcher);
    logout.mockRejectedValue(new Error("Sign-out unavailable"));
    await expect(api.logout()).rejects.toThrow("Sign-out unavailable");
    void api.request("/templates/a").catch(() => undefined);
    await vi.waitFor(() => expect(fetcher).toHaveBeenCalledTimes(2));
    expect(fetcher).toHaveBeenLastCalledWith("https://resource.example/templates/a", expect.anything());
  });
  it("loads a page the browser restores after the sign-out afresh", async () => {
    const { api, reload } = setup();
    dispatchEvent(new PageTransitionEvent("pageshow", { persisted: true }));
    await api.logout();
    dispatchEvent(new PageTransitionEvent("pageshow", { persisted: false }));
    expect(reload).not.toHaveBeenCalled();
    dispatchEvent(new PageTransitionEvent("pageshow", { persisted: true }));
    expect(reload).toHaveBeenCalledOnce();
  });
  it("leaves a restored page as it is after a sign-out that fails", async () => {
    const { api, logout, reload } = setup();
    logout.mockRejectedValue(new Error("Sign-out unavailable"));
    await expect(api.logout()).rejects.toThrow("Sign-out unavailable");
    dispatchEvent(new PageTransitionEvent("pageshow", { persisted: true }));
    expect(reload).not.toHaveBeenCalled();
  });
  it("sends a visitor who is not signed in to sign in again on the next call", async () => {
    const { api, login } = setup(false);
    expect(await api.init()).toBe(false);
    expect(await api.init()).toBe(false);
    expect(login).toHaveBeenCalledTimes(2);
  });
  it("shows a logout failure rather than falsely reporting success", async () => {
    const logout = vi.fn().mockRejectedValue(new Error("Sign-out unavailable"));
    TestBed.configureTestingModule({
      providers: [{ provide: Backend, useValue: { logout } }],
    });
    const page = TestBed.runInInjectionContext(() => new Logout());
    await page.ngOnInit();
    expect(page.error()).toBe("Sign-out unavailable");
  });
});
