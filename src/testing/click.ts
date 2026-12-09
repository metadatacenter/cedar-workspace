/**
 * A click as a handler receives it from `target`, for a spec that calls the handler directly.
 *
 * A browser sets `currentTarget` only while it dispatches an event, and clears it afterwards. This
 * click holds the target as a property of its own, so a spec can pass it to a handler, once or
 * several times, without dispatching it.
 */
export function clickOn(target: EventTarget): MouseEvent {
  return Object.defineProperty(new MouseEvent("click"), "currentTarget", { value: target });
}
