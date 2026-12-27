import { afterEach, beforeAll, describe, expect, it } from "vitest";
import { focusPressedControls } from "./focus-return";
import { defined } from "../testing/defined";
import { instance } from "../testing/instance";

// jsdom, like Safari on macOS, focuses nothing that a pointer presses.
describe("focus of a pressed control", () => {
  beforeAll(() => focusPressedControls(document));
  afterEach(() => {
    document.body.replaceChildren();
  });
  function page() {
    document.body.innerHTML =
      '<input id="name"><button id="create"><span>Create</span></button><button id="off" disabled>Off</button>';
    const name = instance(document.getElementById("name"), HTMLInputElement, "name field");
    name.focus();
    return name;
  }
  function press(target: Element, release: Element = target, cancel = false) {
    const down = new MouseEvent("mousedown", { bubbles: true, cancelable: true, detail: 1 });
    if (cancel) target.addEventListener("mousedown", (e) => e.preventDefault(), { once: true });
    target.dispatchEvent(down);
    release.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, detail: 1 }));
  }

  it("focuses a button pressed on its content, before the button's own click handler runs", () => {
    page();
    const create = instance(document.getElementById("create"), HTMLButtonElement, "Create button");
    let seen: Element | null = null;
    create.addEventListener("click", () => (seen = document.activeElement));
    press(defined(create.querySelector("span"), "Create button's label"));
    expect(document.activeElement).toBe(create);
    expect(seen).toBe(create);
  });

  it("focuses a checkbox pressed on its label, and leaves a text field's label to the browser", () => {
    const name = page();
    document.body.insertAdjacentHTML(
      "beforeend",
      '<label id="on"><span>Owner</span><input type="checkbox"></label><label id="off-label">Off<input type="checkbox" disabled></label><label id="text">Note<input id="note"></label>',
    );
    const label = instance(document.getElementById("on"), HTMLLabelElement, "checkbox label");
    press(instance(document.getElementById("off-label"), HTMLLabelElement, "disabled checkbox label"));
    expect(document.activeElement).toBe(name);
    press(instance(document.getElementById("text"), HTMLLabelElement, "text field label"));
    expect(document.activeElement).toBe(name);
    press(defined(label.querySelector("span"), "label text"));
    expect(document.activeElement).toBe(label.control);
  });

  it("leaves focus where it was for a cancelled press, a drag onto the button and a disabled one", () => {
    const name = page();
    const create = instance(document.getElementById("create"), HTMLButtonElement, "Create button");
    press(create, create, true);
    expect(document.activeElement).toBe(name);
    press(name, create);
    expect(document.activeElement).toBe(name);
    press(instance(document.getElementById("off"), HTMLButtonElement, "disabled button"));
    expect(document.activeElement).toBe(name);
  });

  it("leaves focus where it was for a click the keyboard or a script made", () => {
    const name = page();
    const create = instance(document.getElementById("create"), HTMLButtonElement, "Create button");
    create.dispatchEvent(new MouseEvent("click", { bubbles: true, detail: 0 }));
    expect(document.activeElement).toBe(name);
    create.click();
    expect(document.activeElement).toBe(name);
  });
});
