import { Component, inject } from "@angular/core";
import { TestBed } from "@angular/core/testing";
import { Router, provideRouter } from "@angular/router";
import { describe, it, expect, vi } from "vitest";
import { Confirmation } from "./confirmation";

@Component({ template: "" })
class Page {}

describe("shared confirmation", () => {
  it("does not let a second request replace or approve the pending decision", async () => {
    const confirmation = TestBed.inject(Confirmation);
    const first = confirmation.confirm("Remove a member?");
    expect(await confirmation.confirm("Delete everything?")).toBe(false);
    expect(confirmation.message()).toBe("Remove a member?");
    confirmation.finish(false);
    expect(await first).toBe(false);
    const next = confirmation.confirm("Save this change?");
    confirmation.finish(true);
    expect(await next).toBe(true);
    expect(confirmation.message()).toBe("");
  });
  it("declines a pending decision when a navigation starts", async () => {
    TestBed.configureTestingModule({
      providers: [provideRouter([{ path: "next", component: Page }])],
    });
    const confirmation = TestBed.inject(Confirmation);
    const pending = confirmation.confirm("Delete this group?");
    expect(await TestBed.inject(Router).navigateByUrl("/next")).toBe(true);
    expect(await pending).toBe(false);
    expect(confirmation.message()).toBe("");
    // The next decision is asked rather than refused.
    const next = confirmation.confirm("Remove a member?");
    expect(confirmation.message()).toBe("Remove a member?");
    confirmation.finish(true);
    expect(await next).toBe(true);
  });
  it.each([true, false])(
    "lets a leave check's own question decide its navigation (leave: %s)",
    async (leave) => {
      TestBed.configureTestingModule({
        providers: [
          provideRouter([
            {
              path: "editor",
              component: Page,
              canDeactivate: [() => inject(Confirmation).confirm("Discard your changes?")],
            },
            { path: "next", component: Page },
          ]),
        ],
      });
      const router = TestBed.inject(Router);
      const confirmation = TestBed.inject(Confirmation);
      await router.navigateByUrl("/editor");
      const navigation = router.navigateByUrl("/next");
      await vi.waitFor(() => expect(confirmation.message()).toBe("Discard your changes?"));
      confirmation.finish(leave);
      expect(await navigation).toBe(leave);
      expect(router.url).toBe(leave ? "/next" : "/editor");
    },
  );
});
