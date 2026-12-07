import { afterEach, describe, expect, it } from "vitest";
import { loadAnalytics } from "./analytics";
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

describe("Google Analytics loading", () => {
  afterEach(() => {
    for (const script of gtagScripts()) script.remove();
    delete window.cedarGA4TrackingId;
    delete window.dataLayer;
  });
  for (const id of [undefined, "", "false"])
    it(`loads nothing when the measurement ID is ${JSON.stringify(id) ?? "unset"}`, () => {
      window.cedarGA4TrackingId = id;
      loadAnalytics();
      expect(gtagScripts()).toEqual([]);
      expect(window.dataLayer).toBeUndefined();
    });
  it("loads gtag.js for a measurement ID and configures it once the script has loaded", () => {
    window.cedarGA4TrackingId = "G-TEST123";
    loadAnalytics();
    const scripts = gtagScripts();
    expect(scripts.map((script) => script.src)).toEqual([
      "https://www.googletagmanager.com/gtag/js?id=G-TEST123",
    ]);
    const script = defined(scripts[0], "analytics script");
    expect(script.async).toBe(true);
    expect(window.dataLayer).toEqual([]);
    script.dispatchEvent(new Event("load"));
    const queue = defined(window.dataLayer, "data layer");
    // gtag.js reads each command from an arguments object, as Google's snippet queues it.
    expect(
      queue.map((command) => Object.prototype.toString.call(command)),
    ).toEqual(["[object Arguments]", "[object Arguments]"]);
    expect(queue.map((command) => (isArguments(command) ? Array.from(command) : command))).toEqual([
      ["js", expect.any(Date)],
      ["config", "G-TEST123"],
    ]);
  });
});
