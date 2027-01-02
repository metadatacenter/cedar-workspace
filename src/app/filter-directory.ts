import { Injectable, inject, signal } from "@angular/core";
import { record } from "./access-validation";
import { Backend, HttpError } from "./backend.service";
import { type CategoryNode, findCategory, validCategoryTree } from "./category";
import type { FilterOption } from "./filter-options";
import type { Found } from "./filter-results";
import { I18n } from "./i18n";
import type { Listing, Resource } from "./resource";
import { resourcePathId, resourceSelector } from "./resource-address";
import { type YesNoField, yesNoFields } from "./yes-no-fields";

/** What a filter holds by its identity and shows by its name. */
export type NamedKind = "person" | "category" | "folder" | "template";
/** The most matches a find box lists. */
const resultLimit = 50;
/** The most subfolders one request returns. */
const folderPage = 500;

/** A folder in the Folder filter's tree. */
export interface FolderNode {
  /** Its selector, as the address holds it. */
  id: string;
  name: string;
}
/**
 * Typed words as a query that finds the names holding all of them, whatever they hold. The server's
 * operators are capitals, and a match does not depend on case. A mark that stands alone, such as the dash
 * of "Study - 2", is in no word of a name, so it is asked for only when nothing else was typed.
 */
export const everyWord = (text: string) => {
  const words = text.trim().toLowerCase().split(/\s+/);
  const named = words.filter((word) => /[\p{L}\p{N}]/u.test(word));
  return (named.length ? named : words)
    .map((word) => word.replace(/[^\p{L}\p{N}]/gu, "\\$&"))
    .join(" AND ");
};

/** The people, categories, folders, templates and vocabularies the filters choose from, and their names. */
@Injectable({ providedIn: "root" })
export class FilterDirectory {
  private readonly api = inject(Backend);
  private readonly i18n = inject(I18n);
  /** The name of each identity asked for, or null where it cannot be read. */
  private readonly names = signal<ReadonlyMap<string, string | null>>(new Map());
  private readonly fields = signal<ReadonlyMap<string, YesNoField[]>>(new Map());
  private readonly asked = new Set<string>();
  /** The version of each template seen. */
  private readonly versions = new Map<string, string | undefined>();
  /** The categories last read, for the names of those chosen. */
  private readonly categories = signal<CategoryNode | null>(null);

  /** The current user's own identity. */
  get userId(): string {
    return this.api.profile["@id"] ?? "";
  }
  get homeFolder(): string {
    return resourceSelector(this.api.profile.homeFolderId);
  }
  /** What a chip or a choice shows for an identity: its name, or what stands for one not known. */
  name(kind: NamedKind, id: string): string {
    const name = this.known(kind, id);
    return name === undefined ? "…" : (name ?? this.i18n.t(kind === "person" ? "MoreFilters.NameUnavailable" : "Common.Unknown"));
  }
  private known(kind: NamedKind, id: string): string | null | undefined {
    const root = this.categories();
    if (kind === "category" && root) return findCategory(root, id)?.node["schema:name"] ?? null;
    return this.names().get(`${kind} ${id}`);
  }
  /** Keep a name a list has shown, so that it need not be asked for. */
  learn(kind: NamedKind, id: string, name: string) {
    if (this.names().get(`${kind} ${id}`) !== name)
      this.names.update((names) => new Map(names).set(`${kind} ${id}`, name));
  }
  /** Ask for the name of an identity, unless it is known or already asked for. */
  want(kind: NamedKind, id: string) {
    const key = kind === "category" ? kind : `${kind} ${id}`;
    if (this.known(kind, id) != null || this.asked.has(key)) return;
    this.asked.add(key);
    void this.read(kind, id)
      .catch(() => null)
      .then((name) => {
        if ((kind !== "category" || name === null) && (kind !== "person" || this.known(kind, id) == null))
          this.names.update((names) => new Map(names).set(`${kind} ${id}`, name));
        // A name that could not be read is asked for again when the filter next appears.
        if (name === null) this.asked.delete(key);
      });
  }
  private async read(kind: NamedKind, id: string): Promise<string | null> {
    switch (kind) {
      case "person":
        return this.person(id);
      case "category":
        return findCategory(await this.categoryTree(), id)?.node["schema:name"] ?? null;
      case "folder":
        return this.label(await this.folder(id));
      case "template":
        await this.yesNo(id);
        return this.names().get(`template ${id}`) ?? null;
    }
  }
  private label(resource: Resource): string | null {
    return resource["schema:name"] || resource.name || null;
  }
  private async person(id: string): Promise<string | null> {
    const uuid = id.toLowerCase();
    const iri = this.userId.slice(0, this.userId.lastIndexOf("/") + 1) + uuid;
    try {
      const { data } = await this.api.request<unknown>(`/users/${encodeURIComponent(uuid)}/display-name`);
      if (!record(data) || data["@id"] !== iri || typeof data["schema:name"] !== "string") return null;
      return data["schema:name"].trim() || null;
    } catch (error) {
      // Older resource servers have no display-name route.
      if (!(error instanceof HttpError && error.status === 404)) throw error;
    }
    for (const [param, identity, name] of [
      ["owned_by", "ownedBy", "ownedByUserName"],
      ["created_by", "pav:createdBy", "createdByUserName"],
    ] as const) {
      const { data } = await this.api.request<Listing>(`/search?limit=50&${param}=${uuid}`);
      const found = data.resources?.find((r) => r[identity] === iri && r[name]?.trim());
      if (found) return found[name]?.trim() || null;
    }
    return null;
  }
  async categoryTree(signal?: AbortSignal): Promise<CategoryNode> {
    const { data } = await this.api.request<unknown>("/categories/tree", "GET", undefined, undefined, signal);
    if (!validCategoryTree(data)) throw new Error(this.i18n.t("Errors.UnreadableResponse"));
    this.categories.set(data);
    return data;
  }
  /** A folder's report, whose path says where it is. */
  async folder(id: string, signal?: AbortSignal): Promise<Resource> {
    const { data } = await this.api.request<Resource>(
      "/folders/" + encodeURIComponent(resourcePathId(id)),
      "GET",
      undefined,
      undefined,
      signal,
    );
    return data;
  }
  /** Every folder directly inside another, by name. */
  async subfolders(id: string, signal?: AbortSignal): Promise<FolderNode[]> {
    const folders = new Map<string, FolderNode>();
    for (let offset = 0, total = 1; offset < total; offset += folderPage) {
      const { data } = await this.api.request<Listing>(
        `/folders/${encodeURIComponent(resourcePathId(id))}/contents?resource_types=folder&sort=name&limit=${folderPage}&offset=${offset}`,
        "GET",
        undefined,
        undefined,
        signal,
      );
      total = data.totalCount;
      for (const folder of data.resources) {
        const node = this.folderNode(folder);
        folders.set(node.id, node);
      }
    }
    return [...folders.values()];
  }
  folderNode(folder: Resource): FolderNode {
    const node = {
      id: resourceSelector(folder["@id"]),
      name: this.label(folder) ?? this.i18n.t("Common.Unknown"),
    };
    this.learn("folder", node.id, node.name);
    return node;
  }
  private async search(type: "folder" | "template", text: string, signal: AbortSignal) {
    const words = everyWord(text);
    const { data } = await this.api.request<Listing>(
      `/search?resource_types=${type}&sort=name&limit=${resultLimit}` +
        (words ? "&q_fields=name&q=" + encodeURIComponent(words) : ""),
      "GET",
      undefined,
      undefined,
      signal,
    );
    return data;
  }
  readonly findFolders = async (text: string, signal: AbortSignal): Promise<Found> => {
    const { resources, totalCount } = await this.search("folder", text, signal);
    return {
      options: resources.map((folder) => {
        const { id, name } = this.folderNode(folder);
        return { value: id, label: name, icon: this.folderIcon(id) };
      }),
      more: totalCount > resources.length,
    };
  };
  folderIcon(id: string) {
    return id === this.homeFolder ? "home" : "folder";
  }
  readonly findTemplates = async (text: string, signal: AbortSignal): Promise<Found> => {
    const { resources, totalCount } = await this.search("template", text, signal);
    return {
      options: resources.map((template): FilterOption => {
        const value = resourceSelector(template["@id"]);
        const label = this.label(template) ?? this.i18n.t("Common.Unknown");
        this.learn("template", value, label);
        this.versions.set(value, template["pav:version"]);
        return { value, label, icon: "template", note: template["pav:version"] };
      }),
      more: totalCount > resources.length,
    };
  };
  readonly template = (value: string): FilterOption => {
    const label = this.name("template", value);
    return { value, label, icon: "template", note: this.versions.get(value) };
  };
  readonly findVocabularies = async (text: string, signal: AbortSignal): Promise<Found> => {
    const { data } = await this.api.request<{ termSources: string[]; totalCount: number }>(
      `/search/term-sources?limit=${resultLimit}` + (text ? "&q=" + encodeURIComponent(text) : ""),
      "GET",
      undefined,
      undefined,
      signal,
    );
    return {
      options: data.termSources.map((value) => ({ value, label: value })),
      more: data.totalCount > data.termSources.length,
    };
  };
  readonly vocabulary = (value: string): FilterOption => ({ value, label: value });
  /** The Yes/No fields of a template, once read. */
  yesNoFields(template: string): YesNoField[] | undefined {
    return this.fields().get(template);
  }
  /** Read a template for its Yes/No fields, and its name with them. */
  async yesNo(template: string, signal?: AbortSignal): Promise<YesNoField[]> {
    const known = this.fields().get(template);
    if (known) return known;
    const { data } = await this.api.request<unknown>(
      "/templates/" + encodeURIComponent(resourcePathId(template)),
      "GET",
      undefined,
      undefined,
      signal,
    );
    if (!record(data)) throw new Error(this.i18n.t("Errors.UnreadableResponse"));
    const fields = yesNoFields(data);
    const name = data["schema:name"];
    const version = data["pav:version"];
    if (typeof name === "string" && name) this.learn("template", template, name);
    if (typeof version === "string") this.versions.set(template, version);
    this.fields.update((all) => new Map(all).set(template, fields));
    return fields;
  }
}
