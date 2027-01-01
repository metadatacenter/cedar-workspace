import { TitleCasePipe } from "@angular/common";
import { resourceIri, resourceSelector, resourcePathId } from "./resource-address";
import { applyListingFilters, filtersFromParams } from "./listing-filters";
import { type ListingPlace, filtersInPlace, sendMoreFilters, setFilters } from "./more-filters";
import { bestMatch } from "./listing-preferences";
import type { Category } from "./category";
import type { I18n } from "./i18n";
import { serverLanguage } from "./server-text";
export type ResourceType =
  "folder" | "template" | "element" | "field" | "instance" | "value-constraint";
export interface Resource {
  "@id": string;
  resourceType: ResourceType;
  "schema:name"?: string;
  name?: string;
  "schema:description"?: string;
  "pav:createdOn"?: string;
  "pav:createdBy"?: string;
  "oslc:modifiedBy"?: string;
  "pav:lastUpdatedOn"?: string;
  "pav:version"?: string;
  "bibo:status"?: string;
  ownedByUserName?: string;
  ownedBy?: string;
  createdByUserName?: string;
  lastUpdatedByUserName?: string;
  isOpen?: boolean;
  isOpenImplicitly?: boolean;
  // Whether anyone was given a role on the resource itself. A listing says so, and a report does not.
  isShared?: boolean;
  pathInfo?: Resource[];
  versions?: Resource[];
  // False for a version the report names but the user may not read; its name is withheld.
  activeUserCanRead?: boolean;
  // Set on the folders of a path that hold every user's own, which are the system's.
  isRoot?: boolean;
  isSystem?: boolean;
  isLatestVersion?: boolean;
  // What everyone may do with the resource, when it is shared with everyone.
  everybodyPermission?: "read" | "write" | "none" | null;
  // For each category of the artifact, the path from the root category to it.
  categories?: Category[][];
  numberOfInstances?: number;
  derivedFrom?: Resource;
  isBasedOn?: Resource;
  trustedBy?: string;
  doi?: string;
  "schema:identifier"?: string;
  currentUserPermissions?: {
    capabilities?: string[];
    availableActions?: string[];
    role?: string;
    owner?: boolean;
  };
}
export interface Listing {
  resources: Resource[];
  totalCount: number;
  pathInfo?: Resource[] | null;
}

/** Reject incomplete or ambiguous listing replies before they become selectable rows. */
export function validListing(value: unknown): value is Listing {
  if (!value || typeof value !== "object") return false;
  const listing = value as Listing;
  if (
    !Array.isArray(listing.resources) ||
    !Number.isSafeInteger(listing.totalCount) ||
    listing.totalCount < listing.resources.length
  )
    return false;
  const ids = new Set<string>();
  for (const item of listing.resources) {
    if (
      !item ||
      typeof item["@id"] !== "string" ||
      !item["@id"].trim() ||
      !Object.hasOwn(collections, item.resourceType) ||
      ids.has(item["@id"])
    )
      return false;
    ids.add(item["@id"]);
  }
  return (
    listing.pathInfo == null ||
    (Array.isArray(listing.pathInfo) &&
      listing.pathInfo.every(
        (item) =>
          item && typeof item["@id"] === "string" && !!item["@id"].trim(),
      ))
  );
}
export interface Config {
  resourceRestAPI: string;
  userRestAPI: string;
  groupRestAPI: string;
  workspaceFrontend: string;
  templateDesignerFrontend: string;
  openViewBase: string;
  monitoringFrontend: string;
}
export const collections: Record<ResourceType, string> = {
  folder: "folders",
  template: "templates",
  element: "template-elements",
  field: "template-fields",
  instance: "template-instances",
  "value-constraint": "value-constraints",
};
export const resourceIcons: Record<ResourceType, string> = {
  folder: "artifact-folder",
  template: "artifact-template",
  element: "artifact-element",
  field: "artifact-field",
  instance: "artifact-instance",
  // The shared registry names Lucide’s list-checks icon after its field use.
  "value-constraint": "field-multi-list",
};
export const resourceIcon = (type: ResourceType): string => resourceIcons[type];
// A resource's name, or the word the screen shows for one that has none, in the page's language.
export const title = (r: Resource, untitled: string) =>
  r["schema:name"] || r.name || untitled;
// Templates, elements, fields and value constraints have versions; instances and folders do not.
export const versioned = (r: Resource) =>
  r.resourceType === "template" ||
  r.resourceType === "element" ||
  r.resourceType === "field" ||
  r.resourceType === "value-constraint";
/**
 * The versions older than this one, newest first.
 *
 * The report lists the whole version history, newest first and including this
 * version, so the previous ones are those after it.
 */
export function previousVersions(r: Resource): Resource[] {
  const versions = r.versions ?? [];
  const here = versions.findIndex((v) => v["@id"] === r["@id"]);
  return here < 0 ? [] : versions.slice(here + 1);
}
const titleCase = new TitleCasePipe();
// A version's publication status, translated when Workspace knows it.
export function statusText(r: Resource, i18n: Pick<I18n, "known">): string {
  const status = r["bibo:status"]?.replace("bibo:", "");
  if (!status) return "—";
  return i18n.known("Status." + status, "") || titleCase.transform(status);
}
// The language of the status `statusText` shows, for its `lang` attribute. A status Workspace does
// not know is shown as the term the server sent, such as Retracted for `bibo:retracted`. The
// servers take those terms from the Bibliographic Ontology, whose names are English words, so they
// are marked English. A translated status, and the dash for none, take the page's language.
export function statusLanguage(r: Resource, i18n: Pick<I18n, "known">): string | null {
  const status = r["bibo:status"]?.replace("bibo:", "");
  return status && !i18n.known("Status." + status, "") ? serverLanguage : null;
}
// OpenView serves a resource made open and anything inside an open folder. Its path,
// once read, settles the folders; until then the listing's flag stands in.
export const inOpenView = (r: Resource) => !!r.isOpen || openThroughAFolder(r);
// Whether a link to OpenView is offered: the deployment runs OpenView and serves the
// resource there. The row, the menu and the Info panel all ask this one question.
export const offeredInOpenView = (r: Resource) =>
  window.makeOpenEnabled !== false && inOpenView(r);
// The open folders above a resource, outermost first, once its path is known. It
// stays in OpenView, whatever its own flag says, until each of them is made not open.
export const openFoldersAbove = (r: Resource): Resource[] | undefined =>
  r.pathInfo?.filter((p) => p["@id"] !== r["@id"] && p.isOpen);
// Whether a resource is in OpenView through a folder above it: by its path once
// that is known, and by its listing until then.
export const openThroughAFolder = (r: Resource) => {
  const folders = openFoldersAbove(r);
  return folders ? folders.length > 0 : !!r.isOpenImplicitly;
};
// One sentence naming the open folders above a resource. The key is completed by
// how many there are, or by AFolder while its path is not yet known.
export function openThroughText(
  r: Resource,
  i18n: Pick<I18n, "t">,
  key: string,
): string {
  const folders = openFoldersAbove(r);
  if (!folders?.length) return i18n.t(key + "AFolder");
  const untitled = i18n.t("Common.Untitled");
  const names = folders
    .map((f) => i18n.t("Common.QuotedName", { name: title(f, untitled) }))
    .join(", ");
  return i18n.t(key + (folders.length === 1 ? "Folder" : "Folders"), {
    folders: names,
  });
}
export const can = (r: Resource | undefined, action: string) => {
  const permissions = r?.currentUserPermissions;
  return (
    !!permissions &&
    (!!permissions.capabilities?.includes(action) ||
      !!permissions.availableActions?.includes(action))
  );
};
/** Where the listing an address names is, for the filters that depend on it. */
export function listingPlace(params: URLSearchParams, home: string): ListingPlace {
  if (params.get("viewMode") === "view-special-folders") return { community: true };
  return params.has("search") || params.has("sharing") || params.has("viewMode")
    ? {}
    : { folder: resourceSelector(params.get("folderId") || home) };
}
/** How many items a page of a listing holds. */
export const pageSize = 50;
export function listingPath(
  params: URLSearchParams,
  home: string,
  sort: string,
  offset: number,
  limit = pageSize,
): string {
  // The server ranks a search by best match when the sort names no column.
  const order = [
    ...(params.get("folders") === "first" ? ["foldersFirst"] : []),
    ...(sort === bestMatch ? [] : [sort]),
  ].join(",");
  const query = new URLSearchParams({
    ...(order ? { sort: order } : {}),
    limit: String(limit),
    offset: String(offset),
  });
  const filters = filtersInPlace(filtersFromParams(params).more, listingPlace(params, home));
  // Only instances are made from a template, and they have no versions, so the server takes no version with one.
  if (params.get("version") === "latest" && filters.template === undefined) query.set("version", "latest");
  applyListingFilters(query, params);
  let path: string;
  if (
    params.has("search") ||
    params.has("sharing") ||
    params.get("viewMode") === "view-special-folders" ||
    // A folder's own listing takes none of these filters, so a search of the folder answers them.
    setFilters(filters).length
  ) {
    path = "/search";
    const conditions: string[] = [];
    sendMoreFilters(filters, { query, conditions, iri: (selector) => resourceIri(selector, home) });
    const typed = params.get("search")?.trim();
    if (conditions.length)
      query.set("q", [...(typed && typed !== "*" ? [`(${typed})`] : []), ...conditions].join(" AND "));
    else if (params.has("search")) query.set("q", params.get("search") || "*");
    if (params.has("sharing")) query.set("sharing", params.get("sharing")!);
    if (params.get("viewMode") === "view-special-folders")
      query.set("mode", "special-folders");
  } else
    path =
      "/folders/" +
      encodeURIComponent(resourcePathId(params.get("folderId") || home)) +
      "/contents";
  return path + "?" + query;
}
export function resourceLink(
  r: Resource,
  config: Config,
  folder: string,
  returnTo: string,
  populate = false,
): string {
  if (r.resourceType === "value-constraint" && populate) return "";
  if (r.resourceType === "folder")
    return "/dashboard?folderId=" + encodeURIComponent(resourceSelector(r["@id"]));
  const instance = r.resourceType === "instance" || populate;
  const kind = instance
    ? "instances"
    : {
        template: "templates",
        element: "elements",
        field: "fields",
        instance: "instances",
        "value-constraint": "value-constraints",
      }[r.resourceType];
  const base = (
    instance ? config.workspaceFrontend : config.templateDesignerFrontend
  ).replace(/\/$/, "");
  const query = new URLSearchParams({ returnTo });
  if (populate) query.set("folderId", resourceSelector(folder));
  return `${base}/${kind}/${populate ? "create" : "edit"}/${encodeURIComponent(resourcePathId(r["@id"]))}?${query}`;
}
