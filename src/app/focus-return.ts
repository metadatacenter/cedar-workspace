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
        holders
          .filter((e) => e.isConnected && root.contains(e))
          .map(firstUsableControl)
          .find((control) => control) ?? firstUsableControl(root),
      injector,
    );
}
