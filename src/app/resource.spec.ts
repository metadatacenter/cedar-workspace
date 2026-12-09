import { describe, expect, it } from "vitest";
import {
  listingPath,
  resourceLink,
  Resource,
  can,
  openFoldersAbove,
  statusLanguage,
  statusText,
  title,
  validListing,
} from "./resource";
import { testConfig } from "../testing/config";
const config = testConfig({
  workspaceFrontend: "https://workspace.example",
  templateDesignerFrontend: "https://designer.example",
});
const resource: Resource = {
  "@id": "https://repo.example/templates/a?x=1&y=2",
  resourceType: "template",
};
describe("Workspace navigation contract", () => {
  it.each([
    "",
    "search=heart",
    "sharing=shared-with-me",
    "viewMode=view-special-folders",
  ])("filters latest versions on the server: %s", (mode) => {
    const params = new URLSearchParams(mode);
    params.set("version", "latest");
    const url = new URL(
      listingPath(params, "home", "name", 0),
      "https://api.example",
    );
    expect(url.searchParams.get("version")).toBe("latest");
    params.set("version", "unexpected");
    expect(
      new URL(
        listingPath(params, "home", "name", 0),
        "https://api.example",
      ).searchParams.has("version"),
    ).toBe(false);
  });
  it("lists every version and type without legacy filters", () => {
    const url = new URL(
      listingPath(
        new URLSearchParams(),
        "https://repo.example/folders/home",
        "-name",
        50,
      ),
      "https://api.example",
    );
    expect(url.pathname).toBe(
      "/folders/https%3A%2F%2Frepo.example%2Ffolders%2Fhome/contents",
    );
    expect(Object.fromEntries(url.searchParams)).toEqual({
      sort: "-name",
      limit: "50",
      offset: "50",
    });
  });
  it.each([
    "",
    "search=heart",
    "sharing=shared-with-me",
    "viewMode=view-special-folders",
  ])(
    "requests folders first before the selected sort across listing modes: %s",
    (mode) => {
      const params = new URLSearchParams(mode);
      params.set("folders", "first");
      const url = new URL(
        listingPath(params, "home", "-createdOnTS", 50),
        "https://api.example",
      );
      expect(url.searchParams.get("sort")).toBe("foldersFirst,-createdOnTS");
      expect(url.searchParams.get("offset")).toBe("50");
    },
  );
  it.each([
    ["search", "heart & lung", "q", "heart & lung"],
    ["sharing", "shared-with-me", "sharing", "shared-with-me"],
    ["viewMode", "view-special-folders", "mode", "special-folders"],
  ])("maps %s to the backend", (key, value, target, expected) => {
    const path = listingPath(
      new URLSearchParams({ [key]: value }),
      "home",
      "name",
      0,
    );
    const url = new URL(path, "https://api.example");
    expect(url.pathname).toBe("/search");
    expect(url.searchParams.get(target)).toBe(expected);
  });
  it.each(["template", "element", "field"] as const)(
    "sends %s to the split CED host",
    (kind) => {
      const url = new URL(
        resourceLink(
          { ...resource, resourceType: kind },
          config,
          "folder",
          "https://workspace.example/dashboard?search=a",
        ),
      );
      expect(url.origin).toBe(config.templateDesignerFrontend);
      expect(url.pathname).toContain(encodeURIComponent(resource["@id"]));
      expect(url.searchParams.get("returnTo")).toBe(
        "https://workspace.example/dashboard?search=a",
      );
    },
  );
  it("sends populate and metadata edit to the CEE host", () => {
    expect(
      new URL(resourceLink(resource, config, "folder", "return", true))
        .pathname,
    ).toContain("/instances/create/");
    expect(
      new URL(
        resourceLink(
          { ...resource, resourceType: "instance" },
          config,
          "folder",
          "return",
        ),
      ).pathname,
    ).toContain("/instances/edit/");
  });
  it("does not infer permissions from ownership or roles", () => {
    expect(
      can(
        {
          ...resource,
          currentUserPermissions: { owner: true, role: "manager" },
        },
        "deleteResource",
      ),
    ).toBe(false);
    expect(
      can(
        {
          ...resource,
          currentUserPermissions: { availableActions: ["populate"] },
        },
        "populate",
      ),
    ).toBe(true);
  });
});

describe("A version's status", () => {
  // Hungarian knows draft and published; Workspace knows no other status.
  const hungarian = {
    known: (key: string, fallback: string) =>
      ({ "Status.draft": "Vázlat", "Status.published": "Közzétett" })[key] ?? fallback,
  };
  const version = (status?: string): Resource => ({
    "@id": "v",
    resourceType: "template",
    "bibo:status": status,
  });
  it("is translated when Workspace knows it, and takes the page's language", () => {
    expect(statusText(version("bibo:draft"), hungarian)).toBe("Vázlat");
    expect(statusLanguage(version("bibo:draft"), hungarian)).toBeNull();
  });
  it("is shown as the server's English term when Workspace does not know it, and marked English", () => {
    expect(statusText(version("bibo:retracted"), hungarian)).toBe("Retracted");
    expect(statusLanguage(version("bibo:retracted"), hungarian)).toBe("en");
  });
  it("is a dash, in the page's language, when there is none", () => {
    expect(statusText(version(), hungarian)).toBe("—");
    expect(statusLanguage(version(), hungarian)).toBeNull();
  });
});

describe("Listing replies", () => {
  const item = (id: unknown) => ({ "@id": id, resourceType: "template" });
  const listing = (resources: unknown[], pathInfo?: unknown) => ({
    resources,
    totalCount: resources.length,
    pathInfo,
  });
  it("accepts complete rows and a path of identified folders", () => {
    expect(validListing(listing([item("a"), item("b")], [{ "@id": "home" }]))).toBe(true);
    expect(validListing(listing([], null))).toBe(true);
  });
  it.each([null, "listing", 3])("refuses %s", (value) => {
    expect(validListing(value)).toBe(false);
  });
  it.each([
    ["an empty row", null],
    ["a row whose identity is not text", item(5)],
    ["a row whose identity is blank", item("  ")],
  ])("refuses %s", (_name, row) => {
    expect(validListing(listing([item("a"), row]))).toBe(false);
  });
  it.each([
    ["an empty folder", null],
    ["a folder whose identity is not text", { "@id": 5 }],
    ["a folder whose identity is blank", { "@id": " " }],
  ])("refuses a path with %s", (_name, folder) => {
    expect(validListing(listing([item("a")], [{ "@id": "home" }, folder]))).toBe(false);
  });
});

describe("Resource names and folders", () => {
  it("names a resource without a name with the word the screen gives", () => {
    expect(title({ "@id": "a", resourceType: "folder" }, "Névtelen")).toBe("Névtelen");
    expect(title({ "@id": "a", resourceType: "folder", name: "Short" }, "Névtelen")).toBe("Short");
  });
  it("lists the open folders above a resource, leaving out the resource itself", () => {
    const r: Resource = {
      "@id": "self",
      resourceType: "folder",
      isOpen: true,
      pathInfo: [
        { "@id": "home", resourceType: "folder", isOpen: true },
        { "@id": "closed", resourceType: "folder" },
        { "@id": "self", resourceType: "folder", isOpen: true },
      ],
    };
    expect(openFoldersAbove(r)?.map((f) => f["@id"])).toEqual(["home"]);
  });
});

describe("Listing requests by mode", () => {
  const query = (params: Record<string, string>) =>
    Object.fromEntries(
      new URL(listingPath(new URLSearchParams(params), "home", "name", 0), "https://api.example")
        .searchParams,
    );
  it("sends only the parameters of the mode the address names", () => {
    expect(query({ search: "heart" })).toEqual({ sort: "name", limit: "50", offset: "0", q: "heart" });
    expect(query({ sharing: "shared-with-me" })).toEqual({
      sort: "name",
      limit: "50",
      offset: "0",
      sharing: "shared-with-me",
    });
    expect(query({ viewMode: "view-special-folders" })).toEqual({
      sort: "name",
      limit: "50",
      offset: "0",
      mode: "special-folders",
    });
  });
  it("lists the folder the address names, and the home folder otherwise", () => {
    const path = (params: Record<string, string>) =>
      new URL(listingPath(new URLSearchParams(params), "home", "name", 0), "https://api.example").pathname;
    expect(path({ folderId: "https://repo.example/folders/f" })).toBe(
      "/folders/" + encodeURIComponent("https://repo.example/folders/f") + "/contents",
    );
    expect(path({})).toBe("/folders/home/contents");
  });
  it("searches for everything when the search is empty", () => {
    expect(query({ search: "" }).q).toBe("*");
  });
});

describe("Editor links", () => {
  const hosts = testConfig({
    workspaceFrontend: "https://workspace.example/",
    templateDesignerFrontend: "https://designer.example/",
  });
  const id = "https://repo.example/templates/a";
  const enc = encodeURIComponent(id);
  const link = (resourceType: Resource["resourceType"], populate = false) =>
    resourceLink({ "@id": id, resourceType }, hosts, "https://repo.example/folders/f", "back", populate);
  it("opens a folder in the Workspace dashboard", () => {
    expect(link("folder")).toBe("/dashboard?folderId=" + enc);
  });
  it("opens each kind in its editor at its own path", () => {
    expect(link("template")).toBe(`https://designer.example/templates/edit/${enc}?returnTo=back`);
    expect(link("element")).toBe(`https://designer.example/elements/edit/${enc}?returnTo=back`);
    expect(link("field")).toBe(`https://designer.example/fields/edit/${enc}?returnTo=back`);
    expect(link("instance")).toBe(`https://workspace.example/instances/edit/${enc}?returnTo=back`);
  });
  it("populates a template in the destination folder", () => {
    expect(link("template", true)).toBe(
      `https://workspace.example/instances/create/${enc}?returnTo=back&folderId=` +
        encodeURIComponent("https://repo.example/folders/f"),
    );
  });
});
