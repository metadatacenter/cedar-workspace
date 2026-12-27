import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ChangeUnderWay, overdueSave } from "./change-under-way";

describe("a change under way", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("is in time when none was made", async () => {
    expect(await new ChangeUnderWay().inTime()).toBe(true);
  });
  it("is in time when it ends before its answer is overdue", async () => {
    const change = new ChangeUnderWay();
    const end = change.begin();
    const inTime = change.inTime();
    await vi.advanceTimersByTimeAsync(overdueSave - 1);
    end();
    expect(await inTime).toBe(true);
    expect(vi.getTimerCount()).toBe(0);
  });
  it("is late when it has no answer, whether asked about before or after", async () => {
    const change = new ChangeUnderWay();
    const end = change.begin();
    const before = change.inTime();
    await vi.advanceTimersByTimeAsync(overdueSave);
    expect([await before, await change.inTime()]).toEqual([false, false]);
    // The answer comes after all.
    end();
    await change.ended;
    expect(await change.inTime()).toBe(true);
  });
  it("counts from the latest change", async () => {
    const change = new ChangeUnderWay();
    change.begin()();
    await vi.advanceTimersByTimeAsync(overdueSave);
    const end = change.begin();
    const inTime = change.inTime();
    await vi.advanceTimersByTimeAsync(overdueSave - 1);
    end();
    expect(await inTime).toBe(true);
  });
});
