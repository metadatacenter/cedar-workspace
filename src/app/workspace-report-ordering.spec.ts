import { expect, it, vi } from "vitest";
import { resource, workspaceRig } from "./testing/workspace-fixture";
import { deferred } from "../testing/deferred";
import { Resource } from "./resource";
import { defined } from "../testing/defined";
import { clickOn } from "../testing/click";
import { host } from "../testing/host";

for (const older of ["enrichment", "detail", "menu"])
  for (const newer of ["detail", "menu", "description"])
    for (const oldFirst of [false, true]) {
      if (older === newer) continue;
      it(`${older} cannot replace newer ${newer}; old first=${oldFirst}`, async () => {
        const old = deferred<{ data: Resource }>();
        const fresh = deferred<{ data: Resource }>();
        const r = resource("item", "template");
        const report = vi.fn().mockResolvedValue({ data: r });
        if (older === "enrichment") report.mockReturnValueOnce(old.promise);
        const m = await workspaceRig(report);
        const event = clickOn(document.createElement("button"));
        let previous: Promise<void> | undefined;
        if (older !== "enrichment") {
          report.mockReturnValueOnce(old.promise);
          previous =
            older === "detail" ? m.host.select(r) : m.host.toggleMenu(r, event);
        }
        const latest = {
          ...r,
          "schema:description": "fresh",
          currentUserPermissions: { capabilities: ["readResource"] },
        };
        let next: Promise<void> | undefined;
        if (newer === "description") m.host.descriptionSaved(latest);
        else {
          report.mockReturnValueOnce(fresh.promise);
          next =
            newer === "detail" ? m.host.select(r) : m.host.toggleMenu(r, event);
        }
        const settleOld = async () => {
          old.resolve({ data: { ...r, "schema:description": "stale" } });
          await previous;
          await vi.waitFor(() =>
            expect(
              m.host.state.report.find((op) => op.scope === "enrichment")
                ?.status,
            ).toBe("ready"),
          );
        };
        if (oldFirst) await settleOld();
        fresh.resolve({ data: latest });
        await next;
        if (!oldFirst) await settleOld();
        const row = defined(m.host.rows()[0], "first row");
        expect(row["schema:description"]).toBe("fresh");
        expect(row.currentUserPermissions?.capabilities).toEqual([
          "readResource",
        ]);
        if (m.host.selected())
          expect(defined(m.host.selected(), "selected resource")["schema:description"]).toBe("fresh");
        expect(m.host.error()).toBe("");
        m.fixture.destroy();
      });
    }

it("enriches every template when a short-lived selection takes a template's report", async () => {
  const templates = ["t1", "t2", "t3", "t4", "t5", "t6"].map((id) => resource(id, "template"));
  // Each report answers after a delay and honours its abort signal, as a fetch does.
  const report = vi.fn(
    (r: Resource, signal?: AbortSignal) =>
      new Promise<{ data: unknown }>((resolve, reject) => {
        const timer = setTimeout(
          () =>
            resolve({
              data: {
                ...r,
                currentUserPermissions: { capabilities: ["readResource"], availableActions: ["populate"] },
              },
            }),
          20,
        );
        signal?.addEventListener("abort", () => {
          clearTimeout(timer);
          reject(signal.reason);
        });
      }),
  );
  const m = await workspaceRig(report);
  m.api.request.mockImplementation(async (path) => ({
    data: path.includes("/contents")
      ? { resources: templates, totalCount: templates.length, pathInfo: [] }
      : path.startsWith("/search")
        ? { resources: [], totalCount: 0, pathInfo: [] }
        : resource("home", "folder"),
  }));
  await m.host.load();
  await vi.waitFor(() => expect(m.host.rows()).toHaveLength(6));
  // While the first batch of four is read, the person moves past t5 onto t6. Selecting t6 ends
  // the read of t5's report that selecting t5 started.
  m.host.setSelection(["t5"]);
  m.host.setSelection(["t6"]);
  await vi.waitFor(() =>
    expect(m.host.state.report.find((op) => op.scope === "enrichment")?.status).toBe("ready"),
  );
  await vi.waitFor(() =>
    expect(m.host.rows().every((r) => r.currentUserPermissions?.availableActions?.includes("populate"))).toBe(
      true,
    ),
  );
  m.fixture.detectChanges();
  const rows = [...host(m.fixture).querySelectorAll<HTMLElement>("tr.explorer-item")];
  expect(rows.map((row) => [row.dataset["resourceId"], !!row.querySelector(".explorer-populate")])).toEqual(
    templates.map((t) => [t["@id"], true]),
  );
  m.fixture.destroy();
});
