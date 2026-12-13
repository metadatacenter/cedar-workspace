import { TestBed } from "@angular/core/testing";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FriendlyDatePipe } from "./friendly-date";
import { FolderList } from "./folder-list";
import { provideWorkspaceTranslations } from "./i18n";
import { resource, workspaceRig } from "./testing/workspace-fixture";
import { host } from "../testing/host";

describe("Workspace friendly dates", () => {
  let pipe: FriendlyDatePipe;
  beforeEach(() => {
    pipe = TestBed.runInInjectionContext(() => new FriendlyDatePipe());
  });
  const now = new Date(2026, 8, 22, 12).getTime();
  it.each([
    [0, "Just now"],
    [59_999, "Just now"],
    [60_000, "1 minute ago"],
    [180_000, "3 minutes ago"],
    [3_600_000, "1 hour ago"],
    [10_800_000, "3 hours ago"],
    [86_400_000, "1 day ago"],
    [259_200_000, "3 days ago"],
    [604_799_999, "6 days ago"],
    [604_800_000, "15 Sept"],
  ])("formats an age of %i milliseconds as %s", (age, expected) => {
    expect(pipe.transform(new Date(now - age).toISOString(), now)).toBe(
      expected,
    );
  });
  it("includes the year only outside the current local year", () => {
    expect(pipe.transform(new Date(2026, 3, 6).toISOString(), now)).toBe(
      "6 Apr",
    );
    expect(pipe.transform(new Date(2021, 5, 4).toISOString(), now)).toBe(
      "4 Jun 2021",
    );
  });
  it("updates year comparisons accurately when reused across years", () => {
    const dec2025 = new Date(2025, 11, 15, 12).getTime();
    const jan2026 = new Date(2026, 0, 15, 12).getTime();
    expect(pipe.transform(new Date(2025, 5, 10).toISOString(), dec2025)).toBe("10 Jun");
    expect(pipe.transform(new Date(2025, 5, 10).toISOString(), jan2026)).toBe("10 Jun 2025");
  });
  it("uses an absolute date for future timestamps", () => {
    expect(pipe.transform(new Date(2026, 8, 23).toISOString(), now)).toBe(
      "23 Sept",
    );
  });
  it("handles missing and invalid dates", () => {
    expect(pipe.transform(undefined, now)).toBe("—");
    expect(pipe.transform("invalid", now)).toBe("—");
  });
});

describe("Workspace friendly dates in Hungarian", () => {
  let pipe: FriendlyDatePipe;
  const now = new Date(2026, 8, 22, 12).getTime();
  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [provideWorkspaceTranslations("hu")],
    });
    pipe = TestBed.runInInjectionContext(() => new FriendlyDatePipe());
  });
  // Hungarian keeps the noun singular after a numeral.
  it.each([
    [0, "Az imént"],
    [60_000, "1 perce"],
    [180_000, "3 perce"],
    [3_600_000, "1 órája"],
    [10_800_000, "3 órája"],
    [86_400_000, "1 napja"],
    [259_200_000, "3 napja"],
  ])("formats an age of %i milliseconds as %s", (age, expected) => {
    expect(pipe.transform(new Date(now - age).toISOString(), now)).toBe(
      expected,
    );
  });
  it("formats older dates with the Hungarian locale", () => {
    expect(pipe.transform(new Date(2026, 8, 15).toISOString(), now)).toBe(
      new Intl.DateTimeFormat("hu-HU", {
        day: "numeric",
        month: "short",
      }).format(new Date(2026, 8, 15)),
    );
    expect(pipe.transform(new Date(2021, 5, 4).toISOString(), now)).toBe(
      "2021. jún. 4.",
    );
  });
});

describe("Listing dates of items that just changed", () => {
  afterEach(() => vi.useRealTimers());

  it("reads Just now in the Workspace for an item stamped after the clock last ticked", async () => {
    const m = await workspaceRig();
    // The server stamps the item five seconds after the page's clock last ticked, and the listing
    // arrives ten seconds after that tick.
    const stamp = new Date(m.host.now() + 5_000).toISOString();
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(m.host.now() + 10_000);
    m.api.request.mockImplementation(async (path) => ({
      data: path.includes("/contents")
        ? { resources: [{ ...resource("item", "template"), "pav:lastUpdatedOn": stamp }], totalCount: 1, pathInfo: [] }
        : path.startsWith("/search")
          ? { resources: [], totalCount: 0, pathInfo: [] }
          : resource("home", "folder"),
    }));
    await m.host.load(true);
    m.fixture.detectChanges();
    expect(host(m.fixture).querySelector("tbody time")?.textContent?.trim()).toBe("Just now");
    m.fixture.destroy();
  });

  it("reads Just now in a folder list for a folder stamped after the list was created", () => {
    const fixture = TestBed.createComponent(FolderList);
    fixture.componentRef.setInput("label", "Folders");
    fixture.componentRef.setInput("folders", []);
    fixture.detectChanges();
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(Date.now() + 10_000);
    const stamp = new Date(Date.now() - 5_000).toISOString();
    fixture.componentRef.setInput("folders", [{ "@id": "f1", resourceType: "folder", "pav:lastUpdatedOn": stamp }]);
    fixture.detectChanges();
    expect(host(fixture).querySelector("tbody time")?.textContent?.trim()).toBe("Just now");
  });
});
