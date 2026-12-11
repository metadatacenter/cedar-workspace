import { Component } from "@angular/core";
import { TestBed } from "@angular/core/testing";
import { afterEach, expect, it, vi } from "vitest";
import { RevealFocus } from "./reveal-focus";
import { defined } from "../testing/defined";
import { host } from "../testing/host";
import { instance } from "../testing/instance";

@Component({
  imports: [RevealFocus],
  template: `<header></header>
    <div class="scroll" cedarRevealFocus style="scroll-padding-block: 12px">
      <section></section>
    </div>`,
})
class Host {}

afterEach(() => {
  TestBed.resetTestingModule();
  vi.unstubAllGlobals();
});

async function fixture(
  top = 90,
  { modal = false, wrapperTop }: { modal?: boolean; wrapperTop?: number } = {},
) {
  const f = TestBed.createComponent(Host);
  f.detectChanges();
  await f.whenStable();
  const page = host(f);
  const pane = defined(page.querySelector(".scroll"), "scroll pane");
  vi.spyOn(pane, "getBoundingClientRect").mockReturnValue(
    new DOMRect(0, 106, 800, 500),
  );
  pane.scrollTop = 200;
  const section = defined(page.querySelector("section"), "section");
  const shadow = section.attachShadow({ mode: "open" });
  if (modal) {
    shadow.innerHTML = '<div role="dialog"><input></div>';
  } else if (wrapperTop !== undefined) {
    shadow.innerHTML = '<div class="mat-mdc-text-field-wrapper"><input></div>';
    const wrapper = defined(
      shadow.querySelector(".mat-mdc-text-field-wrapper"),
      "wrapper",
    );
    vi.spyOn(wrapper, "getBoundingClientRect").mockReturnValue(
      new DOMRect(0, wrapperTop, 271, 36),
    );
  } else {
    shadow.innerHTML = "<input>";
  }
  const input = instance(
    shadow.querySelector("input"),
    HTMLInputElement,
    "shadow input",
  );
  vi.spyOn(input, "getBoundingClientRect").mockReturnValue(
    new DOMRect(0, top, 271, 21),
  );
  return { f, pane, shadow, input };
}

it("reveals an obscured shadow input inside the scroll pane", async () => {
  const { pane, input, shadow } = await fixture(90);
  input.focus();
  expect(pane.scrollTop).toBe(172);
  expect(shadow.activeElement).toBe(input);
});

it("reveals the full text-field wrapper when only its top border is clipped", async () => {
  const { pane, input } = await fixture(108, { wrapperTop: 100.5 });
  input.focus();
  expect(pane.scrollTop).toBe(182.5);
});

it("does not scroll an already visible control", async () => {
  const { pane, input } = await fixture(180);
  input.focus();
  expect(pane.scrollTop).toBe(200);
});

it("leaves modal focus to the modal", async () => {
  const { pane, input } = await fixture(20, { modal: true });
  input.focus();
  expect(pane.scrollTop).toBe(200);
});

it("reveals focus moving between controls within the same shadow root and cleans up on destroy", async () => {
  const { f, pane, shadow, input } = await fixture(90);
  const next = document.createElement("input");
  shadow.append(next);
  vi.spyOn(next, "getBoundingClientRect").mockReturnValue(
    new DOMRect(0, 90, 271, 21),
  );
  input.focus();
  pane.scrollTop = 200;
  next.focus();
  expect(pane.scrollTop).toBe(172);
  f.destroy();
  pane.scrollTop = 200;
  next.dispatchEvent(new FocusEvent("focusin", { bubbles: true, composed: true }));
  expect(pane.scrollTop).toBe(200);
});
