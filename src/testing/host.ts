import type { ComponentFixture } from "@angular/core/testing";
import { instance } from "./instance";

/**
 * The element a fixture rendered its component into.
 *
 * Angular types `nativeElement` as `any`, because a component can render where there is no DOM.
 * Specs render in jsdom, where the host is an `HTMLElement`. Reading it through this guard lets the
 * compiler check every property a spec reads from the page.
 */
export const host = (fixture: ComponentFixture<unknown>): HTMLElement =>
  instance(fixture.nativeElement, HTMLElement, "component host");
