import type {} from "../settings";
import { expect, vi, type Mock } from "vitest";
import { TestBed } from "@angular/core/testing";
import { provideRouter } from "@angular/router";
import { Backend } from "../backend.service";
import { Workspace } from "../workspace";
import { ResourceMoves } from "../resource-moves";
import type { Resource } from "../resource";
import { testConfig } from "../../testing/config";
/** A report of one resource, whose answers specs vary beyond what a valid answer holds. */
type Report = (r: Resource, signal?: AbortSignal) => Promise<{ data: unknown }>;
/** A request to the server, whose answers specs vary beyond what a valid answer holds. */
type Request = (
  path: string,
  method?: string,
  body?: unknown,
  etag?: string | null,
  signal?: AbortSignal,
) => Promise<{ data: unknown; etag?: string | null }>;
export const resource = (
  id: string,
  resourceType: Resource["resourceType"] = "element",
): Resource => ({
  "@id": id,
  resourceType,
  "schema:name": id,
  "schema:description": "original",
  currentUserPermissions: {
    capabilities: [
      "readResource",
      "updateResource",
      "moveResource",
      "moveIntoFolder",
    ],
  },
});
/** A promise with the functions that settle it, for a spec that decides when an answer arrives. */
export function deferred<T>() {
  const settle: { resolve?: (value: T) => void; reject?: (error: unknown) => void } = {};
  const promise = new Promise<T>((resolve, reject) => {
    settle.resolve = resolve;
    settle.reject = reject;
  });
  const { resolve, reject } = settle;
  // A promise runs its executor before its constructor returns, so both are set here.
  if (!resolve || !reject) throw new Error("Expected the promise to hand over its settling functions");
  return { promise, resolve, reject };
}
export async function workspaceRig(
  report: Mock<Report> = vi.fn<Report>().mockResolvedValue({ data: resource("item", "template") }),
) {
  const api = {
    init: vi.fn<() => Promise<boolean>>().mockResolvedValue(true),
    profile: { homeFolderId: "home" },
    config: testConfig({
      templateDesignerFrontend: "https://designer.example",
      workspaceFrontend: "https://workspace.example",
      openViewBase: "https://openview.example",
    }),
    report,
    request: vi.fn<Request>(async (path) => ({
      data:
        path.includes("/contents") || path.startsWith("/search")
          ? {
              resources: path.includes("/contents")
                ? [resource("item", "template")]
                : [],
              totalCount: path.includes("/contents") ? 1 : 0,
              pathInfo: [],
            }
          : resource("home", "folder"),
    })),
  };
  const move = vi.fn();
  TestBed.configureTestingModule({
    providers: [
      provideRouter([]),
      { provide: Backend, useValue: api },
      { provide: ResourceMoves, useValue: { move } },
    ],
  });
  const fixture = TestBed.createComponent(Workspace);
  fixture.detectChanges();
  await vi.waitFor(() =>
    expect(fixture.componentInstance.currentFolder()).toBeDefined(),
  );
  return { fixture, host: fixture.componentInstance, api, move };
}
