import { Component } from "@angular/core";
import { TestBed } from "@angular/core/testing";
import { afterEach, expect, it, vi } from "vitest";
import { PinBelow } from "./pin-below";
import { defined } from "../testing/defined";
import { host } from "../testing/host";
import { instance } from "../testing/instance";

@Component({
  imports: [PinBelow],
  template: `<header #bar></header>
    <main>
      <input id="name" />
      <div [cedarPinBelow]="bar"></div>
      <section></section>
    </main>`,
})
class Host {}

afterEach(() => {
  TestBed.resetTestingModule();
  vi.unstubAllGlobals();
  document.documentElement.scrollTop = 0;
});

async function fixture(top = 90, modal = false) {
  let resize = () => {};
  vi.stubGlobal(
    "ResizeObserver",
    class {
      constructor(fn: () => void) {
        resize = fn;
      }
      observe() {}
      disconnect() {}
    },
  );
  const f = TestBed.createComponent(Host);
  f.detectChanges();
  await f.whenStable();
  const page = host(f);
  const bar = defined(page.querySelector("header"), "header"),
    issues = defined(page.querySelector("main > div"), "issue controls");
  Object.defineProperty(bar, "offsetHeight", { value: 68 });
  Object.defineProperty(issues, "offsetHeight", { value: 38 });
  resize();
  const section = defined(page.querySelector("section"), "section");
  const shadow = section.attachShadow({ mode: "open" });
  shadow.innerHTML = modal ? '<div role="dialog"><input></div>' : "<input>";
  const input = instance(shadow.querySelector("input"), HTMLInputElement, "shadow input");
  vi.spyOn(input, "getBoundingClientRect").mockReturnValue(new DOMRect(0, top, 200, 21));
  document.documentElement.scrollTop = 200;
  return { f, input };
}

it("reveals the obscured edge of a focused shadow input below both sticky bars", async () => {
  const { input } = await fixture();
  input.focus();
  expect(document.documentElement.scrollTop).toBe(183);
  expect(instance(input.getRootNode(), ShadowRoot, "shadow root").activeElement).toBe(input);
});
it("does not scroll an already visible field", async () => {
  const { input } = await fixture(180);
  input.focus();
  expect(document.documentElement.scrollTop).toBe(200);
});
it("leaves modal focus to the modal", async () => {
  const { input } = await fixture(20, true);
  input.focus();
  expect(document.documentElement.scrollTop).toBe(200);
});
it("does not scroll the sticky issue controls themselves", async () => {
  const { f } = await fixture();
  const button = document.createElement("button");
  defined(host(f).querySelector("main > div"), "issue controls").append(button);
  vi.spyOn(button, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 68, 200, 38));
  button.focus();
  expect(document.documentElement.scrollTop).toBe(200);
});
it("does not scroll identity controls before the issues and removes its listener on destroy", async () => {
  const { f, input } = await fixture();
  instance(host(f).querySelector("#name"), HTMLInputElement, "name input").focus();
  expect(document.documentElement.scrollTop).toBe(200);
  f.destroy();
  input.dispatchEvent(
    new FocusEvent("focusin", { bubbles: true, composed: true }),
  );
  expect(document.documentElement.scrollTop).toBe(200);
  expect(document.documentElement.style.scrollPaddingTop).toBe("");
});

it("reveals focus moving between controls within the same shadow root", async () => {
  const { input } = await fixture();
  const shadow = instance(input.getRootNode(), ShadowRoot, "shadow root");
  const next = document.createElement("input");
  shadow.append(next);
  vi.spyOn(next, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 90, 200, 21));
  input.focus();
  document.documentElement.scrollTop = 200;
  next.focus();
  expect(document.documentElement.scrollTop).toBe(183);
});
