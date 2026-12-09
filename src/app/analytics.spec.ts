import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Component } from "@angular/core";
import { TestBed } from "@angular/core/testing";
import { provideRouter, Router } from "@angular/router";
import { loadAnalytics, trackPageViews } from "./analytics";
import { provideWorkspaceTranslations } from "./i18n";
import { defined } from "../testing/defined";
import { instances } from "../testing/instance";

/** Whether a queued command is the arguments object of a call. */
const isArguments = (value: unknown): value is IArguments =>
  Object.prototype.toString.call(value) === "[object Arguments]";

const gtagScripts = () =>
  instances(
    document.querySelectorAll('script[src^="https://www.googletagmanager.com/"]'),
    HTMLScriptElement,
    "analytics script",
  );
/** The commands queued for gtag.js, each as the list of its arguments. */
const commands = () =>
  defined(window.dataLayer, "data layer").map((command) =>
    isArguments(command) ? Array.from(command) : command,
  );

describe("Google Analytics loading", () => {
  const address = location.href;
  beforeEach(() => {
    // An address as the OAuth callback and a search leave it: every part after the path is private.
    history.replaceState(null, "", "/dashboard?search=private+term#state=s&code=secret");
  });
  afterEach(() => {
    for (const script of gtagScripts()) script.remove();
    delete window.cedarGA4TrackingId;
    delete window.dataLayer;
    history.replaceState(null, "", address);
    vi.restoreAllMocks();
  });
  for (const id of [undefined, "", "false"])
    it(`loads nothing when the measurement ID is ${JSON.stringify(id) ?? "unset"}`, () => {
      window.cedarGA4TrackingId = id;
      expect(loadAnalytics()).toBeNull();
      expect(gtagScripts()).toEqual([]);
      expect(window.dataLayer).toBeUndefined();
    });
  for (const id of ["UA-12345-1", "g-test123", "G-", 'G-X"><script>', "G-TEST 123"])
    it(`loads nothing for the measurement ID ${JSON.stringify(id)}`, () => {
      const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
      window.cedarGA4TrackingId = id;
      expect(loadAnalytics()).toBeNull();
      expect(gtagScripts()).toEqual([]);
      expect(window.dataLayer).toBeUndefined();
      expect(warn).toHaveBeenCalledOnce();
    });
  it("loads gtag.js for a measurement ID and tells it no query, fragment or page view of its own", () => {
    window.cedarGA4TrackingId = "G-TEST123";
    expect(loadAnalytics()).not.toBeNull();
    const scripts = gtagScripts();
    expect(scripts.map((script) => script.src)).toEqual([
      "https://www.googletagmanager.com/gtag/js?id=G-TEST123",
    ]);
    expect(defined(scripts[0], "analytics script").async).toBe(true);
    // gtag.js reads each command from an arguments object, as Google's snippet queues it.
    expect(
      defined(window.dataLayer, "data layer").map((command) => Object.prototype.toString.call(command)),
    ).toEqual(["[object Arguments]", "[object Arguments]"]);
    expect(commands()).toEqual([
      ["js", expect.any(Date)],
      [
        "config",
        "G-TEST123",
        { page_location: location.origin + "/dashboard", page_referrer: "", send_page_view: false },
      ],
    ]);
  });
  it("records a page view under the title it is given and the address without its query", () => {
    window.cedarGA4TrackingId = "G-TEST123";
    defined(loadAnalytics(), "analytics").pageView("Groups – CEDAR Workspace");
    expect(commands().at(-1)).toEqual([
      "event",
      "page_view",
      { page_location: location.origin + "/dashboard", page_title: "Groups – CEDAR Workspace" },
    ]);
  });
});

@Component({ template: "" })
class Page {}

describe("Page views", () => {
  it("names each page by its route, never by the search or folder it shows", async () => {
    TestBed.configureTestingModule({
      providers: [
        provideWorkspaceTranslations("en"),
        provideRouter([
          { path: "dashboard", component: Page },
          { path: "groups", component: Page, title: "Groups.Title" },
        ]),
      ],
    });
    const pageView = vi.fn();
    TestBed.runInInjectionContext(() => trackPageViews({ pageView }));
    const router = TestBed.inject(Router);
    await router.navigateByUrl("/dashboard?search=private");
    await router.navigateByUrl("/groups");
    expect(pageView.mock.calls).toEqual([["CEDAR Workspace"], ["Groups – CEDAR Workspace"]]);
  });
});
