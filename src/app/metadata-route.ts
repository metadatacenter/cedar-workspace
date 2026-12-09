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
  return {
    consumed: segments,
    posParams: {
      mode,
      id: new UrlSegment(
        segments
          .slice(2)
          .map((s) => s.path)
          .join("/"),
        {},
      ),
    },
  };
};
export const leaveMetadata: CanDeactivateFn<MetadataEditor> = (editor) =>
  editor.mayLeave();
