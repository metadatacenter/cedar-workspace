import { UrlMatcher, UrlSegment, CanDeactivateFn } from "@angular/router";
import type { MetadataEditor } from "./metadata-editor";

export const metadataRoute: UrlMatcher = (segments) => {
  const [first, mode] = segments;
  if (
    first?.path !== "instances" ||
    !mode ||
    !["create", "edit"].includes(mode.path) ||
    segments.length < 3
  )
    return null;
  const rawId = segments
    .slice(2)
    .map((s) => s.path)
    .join("/");
  let decodedId = rawId;
  try {
    decodedId = decodeURIComponent(rawId);
  } catch {}
  if (/(?:^|\/)value-constraints\//i.test(decodedId)) return null;
  return {
    consumed: segments,
    posParams: {
      mode,
      id: new UrlSegment(rawId, {}),
    },
  };
};
export const leaveMetadata: CanDeactivateFn<MetadataEditor> = (editor) =>
  editor.mayLeave();
