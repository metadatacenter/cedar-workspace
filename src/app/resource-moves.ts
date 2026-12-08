import { resourceSelector, resourcePathId } from "./resource-address";
import { Injectable, inject } from "@angular/core";
import { Backend, HttpError } from "./backend.service";
import { I18n } from "./i18n";
import { Resource, can, title } from "./resource";
import { record, validAccessReport } from "./access-validation";
export function validMoveShape(resources: Resource[], target: Resource) {
  const destination = resourceSelector(target["@id"]);
  return (
    target.resourceType === "folder" &&
    resources.length > 0 &&
    resources.every(
      (r) =>
        resourceSelector(r["@id"]) !== destination &&
        !target.pathInfo?.some(
          (p) => resourceSelector(p["@id"]) === resourceSelector(r["@id"]),
        ),
    )
  );
}
/** Whether every entry of a path names an item, so a path can prove what it does not contain. */
const knownPath = (path: unknown): path is { "@id": string }[] =>
  Array.isArray(path) &&
  path.every((p) => record(p) && typeof p["@id"] === "string" && !!p["@id"].trim());
export function validMoveTarget(resources: Resource[], target: Resource) {
  return can(target, "moveIntoFolder") && validMoveShape(resources, target);
}
@Injectable({ providedIn: "root" })
export class ResourceMoves {
  private api = inject(Backend);
  private i18n = inject(I18n);
  /** The name a message gives an item, which says Untitled in the person's language for none. */
  private name(resource: Resource) {
    return title(resource, this.i18n.t("Common.Untitled"));
  }
  async move(selected: Resource[], targetId: string) {
    const moved: string[] = [],
      failed: { resource: Resource; message: string }[] = [];
    // An item selected twice is moved once.
    const resources = [
      ...new Map(selected.map((r) => [resourceSelector(r["@id"]), r])).values(),
    ];
    const target = (
      await this.api.request<Resource>(
        "/folders/" + encodeURIComponent(resourcePathId(targetId)),
      )
    ).data;
    // Only the destination's own path proves that no moved folder contains it.
    if (
      !record(target) ||
      typeof target["@id"] !== "string" ||
      resourceSelector(target["@id"]) !== resourceSelector(targetId) ||
      !knownPath(target.pathInfo)
    )
      throw new Error(this.i18n.t("Explorer.MoveDestinationUnavailable"));
    if (!validMoveTarget(resources, target))
      throw new Error(this.i18n.t("ResourceDialog.DestinationNotAllowed"));
    // Refresh capabilities and revisions before any write. Never silently retry a stale write.
    const prepared = await Promise.all(
      resources.map(async (resource) => {
        const report = (await this.api.report(resource)).data;
        if (!validAccessReport(report, resource))
          throw new Error(
            this.name(resource) +
              ": " +
              this.i18n.t("Explorer.MoveLocationUnavailable"),
          );
        if (!can(report, "moveResource"))
          throw new Error(
            this.name(resource) + ": " + this.i18n.t("Explorer.MoveDenied"),
          );
        const path = report.pathInfo;
        const parent = knownPath(path)
          ? path.filter((p) => p["@id"] !== resource["@id"]).at(-1)?.["@id"]
          : undefined;
        if (!parent)
          throw new Error(
            this.name(resource) +
              ": " +
              this.i18n.t("Explorer.MoveLocationUnavailable"),
          );
        const snapshot = await this.api.snapshot(resource);
        if (
          !record(snapshot.data) ||
          snapshot.data["@id"] !== resource["@id"]
        )
          throw new Error(
            this.name(resource) +
              ": " +
              this.i18n.t("Explorer.MoveLocationUnavailable"),
          );
        if (!snapshot.etag?.trim())
          throw new Error(this.i18n.t("ResourceDialog.NoRevision"));
        return {
          resource,
          report,
          etag: snapshot.etag,
          alreadyThere:
            resourceSelector(parent) === resourceSelector(target["@id"]),
        };
      }),
    );
    const ids = new Set(resources.map((r) => r["@id"]));
    const roots = prepared.filter(
      ({ resource, report }) =>
        !report.pathInfo?.some(
          (p) => p["@id"] !== resource["@id"] && ids.has(p["@id"]),
        ),
    );
    // The selected items inside a root move with it, and stay behind with it.
    const within = (root: Resource) =>
      prepared
        .filter(
          (p) =>
            p.resource["@id"] !== root["@id"] &&
            p.report.pathInfo?.some((parent) => parent["@id"] === root["@id"]),
        )
        .map((p) => p.resource);
    const fail = (root: Resource, message: string) => {
      for (const resource of [root, ...within(root)])
        failed.push({ resource, message });
    };
    for (const [index, { resource, etag, alreadyThere }] of roots.entries()) {
      try {
        // A previous move may have committed while its response and the listing
        // refresh were lost. Confirm placement without submitting that move again.
        if (!alreadyThere)
          await this.api.request(
            "/command/move-resource-to-folder",
            "POST",
            {
              "@id": resourceSelector(resource["@id"]),
              targetFolderId: resourceSelector(targetId),
            },
            etag,
          );
        moved.push(resource["@id"], ...within(resource).map((r) => r["@id"]));
      } catch (e) {
        fail(resource, e instanceof Error ? e.message : String(e));
        // Each move stands alone, so one refused or with an unknown outcome leaves the rest to go on;
        // the refreshed listing then shows where each item is. A session that has ended would refuse
        // every later move too, so the rest are not sent, and each says so.
        if (e instanceof HttpError && e.status === 401) {
          for (const rest of roots.slice(index + 1))
            fail(rest.resource, this.i18n.t("Explorer.MoveNotAttempted"));
          break;
        }
      }
    }
    return { moved, failed };
  }
}
