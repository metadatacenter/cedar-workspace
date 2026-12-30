import { defineConfig } from "@playwright/test";
import { CHROMIUM_ONLY } from "./tests/browser-tags.mjs";
import { mkdirSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

// macOS 27 refuses Firefox its Application Support folder unless the app that started the run
// has been granted access, and Firefox then exits with "Could not find profile folder". On macOS
// it gets a home folder of its own; the profile Playwright gives it is unchanged. Firefox marks
// the Downloads and Library folders it creates there undeletable, so the home is a fixed folder
// beside Playwright's browser cache, never one a build's temporary directory would remove.
const firefoxHome = join(
  homedir(),
  "Library",
  "Caches",
  "playwright-firefox-home",
);
if (process.platform === "darwin") mkdirSync(firefoxHome, { recursive: true });
const firefoxLaunch =
  process.platform === "darwin"
    ? { env: { ...process.env, CFFIXED_USER_HOME: firefoxHome } }
    : {};
const port = Number(process.env.PORT || 4797);
const fullTrace = process.env.CEDAR_TEST_TRACE === "on";
// Firefox alone applies text-only zoom on request.
const FIREFOX_ONLY = "**/text-zoom.spec.mjs";
export default defineConfig({
  reporter: [[process.env.CI ? "line" : "list"], ["json", { outputFile: `test-reports/cedar-playwright-${process.pid}.json` }]],
  testDir: "./tests",
  fullyParallel: true,
  workers: process.env.CEDAR_TEST_WORKERS
    ? Number(process.env.CEDAR_TEST_WORKERS)
    : undefined,
  // New functional/accessibility specs automatically run in every engine.
  projects: [
    {
      name: "",
      testIgnore: FIREFOX_ONLY,
      use: {
        browserName: "chromium",
        // Complete raster tiles keep the existing zero-difference pixel baselines stable.
        launchOptions: { args: ["--disable-partial-raster"] },
      },
    },
    ...["firefox", "webkit"].map((browserName) => ({
      name: browserName,
      testIgnore: browserName === "firefox" ? [] : FIREFOX_ONLY,
      // Chromium alone exposes CDP's continuous synthetic touch input.
      grepInvert: new RegExp(CHROMIUM_ONLY),
      use: {
        browserName,
        ...(browserName === "firefox" ? { launchOptions: firefoxLaunch } : {}),
        // An intermittent Firefox stall needs the original action/network timeline.
        // DOM snapshots also enable Playwright's network recording. Skip the
        // screenshot filmstrip by default; CEDAR_TEST_TRACE=on keeps it too.
        trace: fullTrace ? "retain-on-failure" : browserName === "firefox" ? {
          mode: "retain-on-failure",
          snapshots: true,
          screenshots: false,
          sources: false,
        } : "off",
      },
    })),
  ],
  forbidOnly: !!process.env.CI,
  // A retry must not hide an unreliable case.
  retries: 0,
  // Every case runs, in CI too, so one run shows everything that is broken.
  maxFailures: 0,
  expect: {
    toHaveScreenshot: {
      maxDiffPixels: 0,
      threshold: 0.02,
      animations: "disabled",
    },
  },
  use: {
    baseURL: `http://localhost:${port}`,
    viewport: { width: 1440, height: 1000 },
    timezoneId: "UTC",
    locale: "en-US",
    trace: fullTrace ? "retain-on-failure" : "off",
    screenshot: process.env.CI ? "only-on-failure" : "off",
  },
  webServer: {
    command: "node serve.mjs",
    url: `http://localhost:${port}`,
    reuseExistingServer: false,
  },
});
