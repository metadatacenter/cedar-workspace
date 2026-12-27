const controls = "a[href], button, input, select, textarea, [role=treeitem], [tabindex='0']";

export type Box = Pick<DOMRect, "left" | "right" | "top" | "bottom">;

/** Where the controls in the window are, other than those `ignored` leaves out. */
export function controlBoxes(ignored: (control: HTMLElement) => boolean): Box[] {
  return [...document.querySelectorAll<HTMLElement>(controls)]
    .filter((control) => !ignored(control))
    .map((control) => ({ control, box: control.getBoundingClientRect() }))
    .filter(
      ({ control, box }) =>
        box.width > 0 && box.bottom > 0 && box.top < innerHeight && control.checkVisibility(),
    )
    .map(({ box }) => box);
}

/** How much of the controls at `boxes` something shown at `box` would cover. */
export const covered = (box: Box, boxes: Box[]) =>
  boxes.reduce((sum, { left, right, top, bottom }) => {
    const width = Math.min(right, box.right) - Math.max(left, box.left);
    const height = Math.min(bottom, box.bottom) - Math.max(top, box.top);
    return width > 0 && height > 0 ? sum + width * height : sum;
  }, 0);

/** Whether something shown at `box` would cover a control on the page, other than one `ignored` lets it cover. */
export function coversControl(
  box: Box,
  ignored: (control: HTMLElement) => boolean,
) {
  return [...document.querySelectorAll<HTMLElement>(controls)].some((control) => {
    if (ignored(control)) return false;
    const { left, right, top, bottom, width } = control.getBoundingClientRect();
    const over = width > 0 && left < box.right && right > box.left && top < box.bottom && bottom > box.top;
    // A closed menu keeps the boxes of the controls inside it.
    return over && control.checkVisibility();
  });
}
