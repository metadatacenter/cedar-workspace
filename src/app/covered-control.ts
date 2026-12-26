const controls = "a[href], button, input, select, textarea, [role=treeitem], [tabindex='0']";

/** Whether something shown at `box` would cover a control on the page, other than one `ignored` lets it cover. */
export function coversControl(
  box: Pick<DOMRect, "left" | "right" | "top" | "bottom">,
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
