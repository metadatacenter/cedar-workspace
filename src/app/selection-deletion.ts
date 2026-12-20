import {
  parseDeletionOutcome,
  parseDeletionPlan,
  validOutsideInstance,
} from "./deletion-validation";
import { record, validAccessReport } from "./access-validation";
import { I18n } from "./i18n";
import { Injectable, inject } from "@angular/core";
import { Backend } from "./backend.service";
import { resourceTypes } from "./listing-filters";
import { Resource, ResourceType, can, title } from "./resource";
import type {
  DeletionItem,
  DeletionPlan,
  DeletionOutcome,
  OutsideInstance,
} from "./folder-deletion-dialog";

export const emptyCounts = (): Record<ResourceType, number> => ({
  folder: 0,
  template: 0,
  element: 0,
  field: 0,
  instance: 0,
  "value-constraint": 0,
});
export interface DeletionRoot {
  resource: Resource;
  plan?: DeletionPlan;
  etag?: string;
}
export interface SelectionPlan {
  inventory: DeletionPlan;
  roots: DeletionRoot[];
}

export class SelectionInventoryError extends Error {
  constructor(
    readonly resource: Resource,
    readonly failure: unknown,
  ) {
    super();
  }
}

/** Keep the server's per-folder safety boundary and content ETags; never invent a bulk token. */
@Injectable({ providedIn: "root" })
export class SelectionDeletion {
  private readonly api = inject(Backend);
  private readonly i18n = inject(I18n);
  /** Check a selection for deletion. Every read is made under `signal`, which ends a check no one waits for. */
  async prepare(selection: Resource[], signal?: AbortSignal): Promise<SelectionPlan> {
    const resources = [
      ...new Map(selection.map((r) => [r["@id"], r])).values(),
    ];
    if (!resources.length)
      throw new Error(this.i18n.t("SelectionDeletion.InventoryUnavailable"));
    const folders = resources.filter((r) => r.resourceType === "folder");
    const replies = await Promise.allSettled(
      folders.map(async (resource) => {
        const response = await this.api.request<unknown>(
          this.api.path(resource) + "/deletion",
          "GET",
          undefined,
          undefined,
          signal,
        );
        const parsed = parseDeletionPlan(response.data, resource["@id"]);
        if (!parsed)
          throw new Error(
            this.i18n.t("SelectionDeletion.InventoryUnavailable"),
          );
        return { resource, plan: parsed };
      }),
    );
    const plans = replies.flatMap((reply) =>
      reply.status === "fulfilled" ? [reply.value] : [],
    );
    const coveredByOther = (id: string) =>
      plans.some(
        (p) =>
          p.resource["@id"] !== id && p.plan.items.some((i) => i.id === id),
      );
    // A selected descendant is governed by its selected ancestor's complete inventory,
    // including descendants that cannot themselves obtain a root-owner deletion token.
    replies.forEach((reply, index) => {
      const folder = folders[index];
      if (reply.status === "rejected" && folder && !coveredByOther(folder["@id"]))
        throw new SelectionInventoryError(folder, reply.reason);
    });
    const roots: DeletionRoot[] = plans.filter(
      (p) => !coveredByOther(p.resource["@id"]),
    );
    if (folders.length && !roots.length)
      throw new Error(this.i18n.t("SelectionDeletion.InventoryUnavailable"));
    const items: DeletionItem[] = [];
    const seen = new Set<string>();
    let allowed = true;
    for (const root of roots) {
      const p = root.plan!;
      if (!p.token || !p.items.some((i) => i.id === root.resource["@id"]))
        throw new Error(this.i18n.t("SelectionDeletion.InventoryUnavailable"));
      const inventoryCounts = emptyCounts();
      for (const item of p.items) inventoryCounts[item.type]++;
      if (
        resourceTypes.some(
          ({ value: type }) => inventoryCounts[type] !== p.counts[type],
        )
      )
        throw new Error(this.i18n.t("SelectionDeletion.InventoryUnavailable"));
      allowed &&= p.allowed;
      for (const item of p.items) {
        // Overlap between separate roots means the tree changed during planning.
        if (item.id && seen.has(item.id))
          throw new Error(
            this.i18n.t("SelectionDeletion.InventoryUnavailable"),
          );
        if (item.id) seen.add(item.id);
        items.push(item);
      }
    }
    for (const resource of resources.filter(
      (r) => r.resourceType !== "folder" && !seen.has(r["@id"]),
    )) {
      const report = (await this.api.report(resource, signal)).data;
      const snapshot = await this.api.snapshot(resource, true, signal);
      if (
        !validAccessReport(report, resource) ||
        snapshot.data?.["@id"] !== resource["@id"] ||
        !snapshot.etag?.trim()
      )
        throw new Error(this.i18n.t("SelectionDeletion.InventoryUnavailable"));
      const references =
        resource.resourceType === "template" ? report.numberOfInstances : 0;
      if (
        references === undefined ||
        !Number.isSafeInteger(references) ||
        references < 0
      )
        throw new Error(this.i18n.t("SelectionDeletion.InventoryUnavailable"));
      const deletable = can(report, "deleteResource");
      allowed &&= deletable && references === 0;
      let restrictedReferences = 0;
      let accessibleReferences: OutsideInstance[] = [];
      if (resource.resourceType === "template" && references > 0) {
        const inspected = await this.inspectTemplateReferences(
          resource,
          references,
          signal,
        );
        restrictedReferences = inspected.restricted;
        accessibleReferences = inspected.accessible;
      }
      roots.push({
        resource: {
          ...resource,
          ...report,
          ...snapshot.data,
          resourceType: resource.resourceType,
        },
        etag: snapshot.etag,
      });
      items.push({
        id: resource["@id"],
        name: title({ ...resource, ...snapshot.data }, this.i18n.t("Common.Untitled")),
        type: resource.resourceType,
        parentId: null,
        depth: 0,
        deletable,
        protectedFolder: false,
        instancesInside: 0,
        instancesOutside: references,
        instancesOutsideRestricted: restrictedReferences,
        accessibleOutsideInstances: accessibleReferences,
      });
    }
    const counts = emptyCounts();
    items.forEach((i) => counts[i.type]++);
    return {
      roots,
      inventory: {
        token: "",
        allowed,
        counts,
        items,
        restrictedItems: items.filter((i) => !i.deletable).length,
        protectedFolders: items.filter((i) => i.protectedFolder).length,
        templatesWithInstances: items.filter(
          (i) => i.instancesInside + i.instancesOutside > 0,
        ).length,
        templatesWithOutsideInstances: items.filter(
          (i) => i.instancesOutside > 0,
        ).length,
        instancesOutside: items.reduce((n, i) => n + i.instancesOutside, 0),
        instancesOutsideRestricted: items.reduce(
          (n, i) => n + (i.instancesOutsideRestricted ?? 0),
          0,
        ),
      },
    };
  }
  /** Best-effort permission-scoped instance lookup for individually selected templates. */
  private async inspectTemplateReferences(
    resource: Resource,
    expectedTotal: number,
    signal?: AbortSignal,
  ): Promise<{ restricted: number; accessible: OutsideInstance[] }> {
    try {
      const reply = await this.api.request<unknown>(
        this.api.path(resource) + "/references",
        "GET",
        undefined,
        undefined,
        signal,
      );
      const data = reply?.data;
      if (
        !record(data) ||
        !Number.isSafeInteger(data.totalCount) ||
        !Number.isSafeInteger(data.restrictedCount) ||
        (data.restrictedCount as number) < 0 ||
        (data.restrictedCount as number) > (data.totalCount as number) ||
        !Array.isArray(data.instances) ||
        data.totalCount !== expectedTotal
      )
        return { restricted: 0, accessible: [] };
      const restricted = data.restrictedCount as number;
      const accessible: OutsideInstance[] = [];
      const seen = new Set<string>();
      for (const entry of data.instances) {
        if (!validOutsideInstance(entry) || seen.has(entry.id))
          return { restricted: 0, accessible: [] };
        seen.add(entry.id);
        accessible.push(entry);
      }
      if (accessible.length > expectedTotal - restricted)
        return { restricted: 0, accessible: [] };
      return { restricted, accessible };
    } catch {
      return { restricted: 0, accessible: [] };
    }
  }
  async execute(root: DeletionRoot): Promise<DeletionOutcome> {
    if (root.plan) {
      const parsed = parseDeletionPlan(root.plan, root.resource["@id"]);
      if (!parsed || !parsed.allowed)
        throw new Error(this.i18n.t("SelectionDeletion.InventoryUnavailable"));
      const response = await this.api.request<unknown>(
        this.api.path(root.resource) + "/deletion",
        "POST",
        { token: parsed.token },
      );
      const outcome = parseDeletionOutcome(response.data, parsed);
      if (!outcome)
        throw new Error(this.i18n.t("SelectionDeletion.Uncertain"));
      return outcome;
    }
    if (!root.etag?.trim())
      throw new Error(this.i18n.t("SelectionDeletion.InventoryUnavailable"));
    await this.api.request(
      this.api.path(root.resource),
      "DELETE",
      undefined,
      root.etag,
    );
    const deleted = emptyCounts();
    deleted[root.resource.resourceType] = 1;
    return { status: "completed", deleted, remaining: 0 };
  }
}
