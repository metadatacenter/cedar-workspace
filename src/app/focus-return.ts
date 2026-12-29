import { Injector, afterNextRender } from "@angular/core";

/**
 * Return focus that an action took from the page, once Angular has drawn the action's outcome.
 *
 * An action disables controls while it runs, which takes focus from the one pressed, and its
 * outcome can remove that control. Focus goes back to the control that had it when that is still
 * there and enabled, and otherwise to the control `fallback` gives. Focus the person has since
 * moved stays where they put it.
 */
export function returnFocus(
  focused: Element | null,
  fallback: (() => HTMLElement | null | undefined) | null | undefined,
  injector: Injector,
) {
  afterNextRender(
    () =>
      // A form control takes its disabled binding a microtask after Angular draws it, so the
      // controls are read once that has happened.
      queueMicrotask(() => {
        // A focused control the action left disabled keeps focus until the browser next draws the
        // page, and loses it then. This can run first, so such a control counts as having lost it.
        const active = document.activeElement;
        if (active && active !== document.body && !active.matches(":disabled")) return;
        const before =
          focused instanceof HTMLElement &&
          focused !== document.body &&
          focused.isConnected &&
          !focused.matches(":disabled")
            ? focused
            : null;
        (before ?? fallback?.())?.focus();
      }),
    { injector },
  );
}

/**
 * The first control inside `root` that can take focus. A toast's controls do not count: the toast
 * leaves after a few seconds, and focus would keep it showing.
 */
export function firstUsableControl(root: Element | null | undefined) {
  return (
    [
      ...(root?.querySelectorAll<HTMLElement>(
        "input:not(:disabled), select:not(:disabled), textarea:not(:disabled), button:not(:disabled), a[href]",
      ) ?? []),
    ].find((control) => !control.closest("cedar-toast")) ?? null
  );
}

/**
 * Note the control that has focus inside `root` as an action starts, and return a function that
 * gives focus back once the action ends, as `returnFocus` does. When the control is gone by then,
 * or stays disabled, focus goes to the first usable control of the closest element that held it
 * and is still on the page, and otherwise to the first usable control of `root`. Focus that was
 * outside `root`, or on `root` itself, is not the action's to return, and the function then does
 * nothing.
 */
export function focusTakenFrom(
  root: HTMLElement | null | undefined,
  injector: Injector,
  preferred?: () => HTMLElement | null | undefined,
): () => void {
  const focused = document.activeElement;
  if (
    !(root instanceof HTMLElement) ||
    !(focused instanceof HTMLElement) ||
    focused === root ||
    !root.contains(focused)
  )
    return () => undefined;
  // The elements that hold the control are noted now, as the action can remove it from them.
  const holders: Element[] = [];
  for (let e = focused.parentElement; e && e !== root; e = e.parentElement) holders.push(e);
  return () =>
    returnFocus(
      focused,
      () =>
        preferred?.() ??
        holders
          .filter((e) => e.isConnected && root.contains(e))
          .map(firstUsableControl)
          .find((control) => control) ??
        firstUsableControl(root),
      injector,
    );
}

const pressable =
  'button, summary, a[href], input[type="checkbox"], input[type="radio"], input[type="button"], input[type="submit"], input[type="reset"]';

/**
 * Give a control pressed with a pointer the focus that Chromium and Firefox give it. Safari on
 * macOS leaves focus where it was, or moves it to the page. An action then cannot tell which
 * control started it, and the focus it returns or moves when it ends stays on the page. A press
 * whose mousedown was cancelled, as an option list cancels it to keep focus in its field, takes no
 * focus in any browser and is left alone. A press on the label of a checkbox or radio button counts
 * as one on the control. Every browser focuses a text field itself. Controls inside another
 * component's shadow root are that component's to focus.
 */
export function focusPressedControls(document: Document) {
  let press: MouseEvent | undefined;
  document.addEventListener("mousedown", (event) => (press = event), true);
  document.addEventListener(
    "click",
    (event) => {
      const pressed = press;
      press = undefined;
      // A click the keyboard or a script made has no pointer press behind it.
      if (!pressed || pressed.defaultPrevented || event.detail === 0) return;
      if (!(event.target instanceof Element)) return;
      const area = event.target.closest<HTMLElement>(`${pressable}, label`);
      const control = area instanceof HTMLLabelElement ? area.control : area;
      // The press must have begun on the control too, as a drag onto it focuses nothing.
      if (
        area &&
        control?.matches(pressable) &&
        !control.matches(":disabled") &&
        pressed.target instanceof Node &&
        area.contains(pressed.target) &&
        document.activeElement !== control
      )
        control.focus({ preventScroll: true });
    },
    true,
  );
}
