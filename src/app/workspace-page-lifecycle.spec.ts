import { HttpError } from "./backend.service";
import { expect, it, vi } from "vitest";
import { resource, workspaceRig } from "./testing/workspace-fixture";
import { deferred } from "../testing/deferred";
import { defined } from "../testing/defined";
import { instance } from "../testing/instance";

for (const departure of ["beforeunload", "pagehide"])
it(`${departure} cancels enrichment, and a persisted pageshow restarts it without losing selection`, async () => {
  const m = await workspaceRig();
  const rows = Array.from({ length: 8 }, (_, index) => resource(`item-${index}`, "template"));
  m.api.request.mockImplementation(async (path: string) => ({ data: path.includes("/contents") ? { resources: rows, totalCount: rows.length, pathInfo: [] } : resource("home", "folder") }));
  const pending = deferred<never>();
  m.api.report.mockReset().mockReturnValue(pending.promise);
  await m.host.load();
  await vi.waitFor(() => expect(m.api.report).toHaveBeenCalledTimes(4));
  const signals = m.api.report.mock.calls.map((args) => instance(args[1], AbortSignal, "report signal"));
  const row = defined(rows[0], "first row");
  m.host.selectionIds.set([row["@id"]]);
  m.host.selected.set(row);
  window.dispatchEvent(departure === "pagehide"
    ? new PageTransitionEvent("pagehide", { persisted: true })
    : new Event("beforeunload", { cancelable: true }));
  expect(signals.every((signal) => signal.aborted)).toBe(true);
  pending.reject(new DOMException("Page left", "AbortError"));
  await new Promise(resolve => setTimeout(resolve, 0));
  expect(m.api.report).toHaveBeenCalledTimes(4);
  m.api.report.mockImplementation(async (row) => ({ data: row }));
  window.dispatchEvent(new PageTransitionEvent("pageshow", { persisted: true }));
  await vi.waitFor(() => expect(m.api.report).toHaveBeenCalledTimes(12));
  expect(m.host.selectionIds()).toEqual([row["@id"]]);
  expect(m.host.selected()?.["@id"]).toBe(row["@id"]);
  expect(m.host.error()).toBe("");
  m.fixture.destroy();
  const count = m.api.report.mock.calls.length;
  window.dispatchEvent(new PageTransitionEvent("pageshow", { persisted: true }));
  expect(m.api.report).toHaveBeenCalledTimes(count);
});


for (const status of [0, 404]) {
  it(`a ${status === 0 ? 'transport interruption stops the next batch' : 'single HTTP refusal leaves other reports running'}`, async () => {
    const m = await workspaceRig();
    const rows = Array.from({ length: 8 }, (_, index) => resource(`item-${index}`, "template"));
    m.api.request.mockImplementation(async (path: string) => ({ data: path.includes("/contents") ? { resources: rows, totalCount: rows.length, pathInfo: [] } : resource("home", "folder") }));
    m.api.report.mockReset().mockImplementation(async (row) => {
      if (row["@id"] === "item-0") throw new HttpError(status, "Unavailable");
      return { data: row };
    });
    await m.host.load();
    await vi.waitFor(() => expect(m.host.state.report.find(op => op.scope === "enrichment")?.status).toBe(status === 0 ? "error" : "ready"));
    expect(m.api.report).toHaveBeenCalledTimes(status === 0 ? 4 : 8);
    m.api.report.mockClear().mockImplementation(async row => ({ data: row }));
    await m.host.load(true);
    await vi.waitFor(() => expect(m.api.report).toHaveBeenCalledTimes(8));
    expect(m.host.error()).toBe("");
    m.fixture.destroy();
  });
}

// A read whose answer the page will not use ends, so it does not keep the connection or the server
// busy. Such reads are the listing a newer listing replaced, the details of an item no longer
// selected, and every read under way when the page closes.
it("ends the reads that a newer listing, selection or closing replaced", async () => {
  const m = await workspaceRig();
  const signals: AbortSignal[] = [];
  const hold = (signal: AbortSignal | undefined) => {
    signals.push(instance(signal, AbortSignal, "read signal"));
    return deferred<never>().promise;
  };
  m.api.request.mockImplementation((_path, _method, _body, _etag, signal) => hold(signal));
  void m.host.load();
  await vi.waitFor(() => expect(signals).toHaveLength(1));
  void m.host.load();
  await vi.waitFor(() => expect(signals).toHaveLength(2));
  expect(signals.map((signal) => signal.aborted)).toEqual([true, false]);
  m.api.report.mockImplementation((_r, signal) => hold(signal));
  void m.host.select(resource("a", "template"));
  void m.host.select(resource("b", "template"));
  await vi.waitFor(() => expect(signals).toHaveLength(4));
  expect(signals.map((signal) => signal.aborted)).toEqual([true, false, true, false]);
  m.fixture.destroy();
  expect(signals.every((signal) => signal.aborted)).toBe(true);
});
