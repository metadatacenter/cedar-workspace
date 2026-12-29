const controls = "a[href], button, input, select, textarea, [role=treeitem], [tabindex='0']";

export type Box = Pick<DOMRect, "left" | "right" | "top" | "bottom">;

/** The part of the window `element` can show its content in, which the areas that scroll around it limit. */
function shownIn(element: Element | null, known: Map<Element, Box>): Box {
  // The page itself scrolls the window, so its own box limits nothing.
  if (!element || element === document.body) return { left: 0, top: 0, right: innerWidth, bottom: innerHeight };
  const before = known.get(element);
  if (before) return before;
  const parent =
    element.parentElement ??
    (element.getRootNode() instanceof ShadowRoot
      ? (element.getRootNode() as ShadowRoot).host
      : null);
  let area = shownIn(parent, known);
  if (/auto|scroll|hidden|clip/.test(getComputedStyle(element).overflowY))
    area = common(area, element.getBoundingClientRect());
  known.set(element, area);
  return area;
}
const common = (a: Box, b: Box): Box => ({
  left: Math.max(a.left, b.left),
  top: Math.max(a.top, b.top),
  right: Math.min(a.right, b.right),
  bottom: Math.min(a.bottom, b.bottom),
});

/** Collect matching controls across the document and any nested open shadow roots. */
function queryDeepControls(root: ParentNode): HTMLElement[] {
  const found: HTMLElement[] = [];
  const visit = (node: ParentNode) => {
    for (const el of node.querySelectorAll<HTMLElement>("*")) {
      if (el.matches(controls)) found.push(el);
      if (el.shadowRoot) visit(el.shadowRoot);
    }
  };
  visit(root);
  return found;
}

/** Where the controls of `within` show in the window, other than those `ignored` leaves out. One that
 * is scrolled out of sight shows nowhere.
 */
export function controlBoxes(within: ParentNode, ignored: (control: HTMLElement) => boolean): Box[] {
  const areas = new Map<Element, Box>();
  return queryDeepControls(within)
    .filter((control) => !ignored(control))
    .map((control) => {
      const parent =
        control.parentElement ??
        (control.getRootNode() instanceof ShadowRoot
          ? (control.getRootNode() as ShadowRoot).host
          : null);
      return {
        control,
        box: common(shownIn(parent, areas), control.getBoundingClientRect()),
      };
    })
    .filter(({ control, box }) => box.right > box.left && box.bottom > box.top && control.checkVisibility())
    .map(({ box }) => box);
}

/**
 * Visible text line rectangles inside `within` (excluding `ignored` subtrees and visually hidden
 * regions), clipped to their scroll containers. Used as a secondary tie-breaker so floating notices
 * avoid covering headings, instructions, and table headers when open space exists.
 */
export function textBoxes(within: ParentNode, ignored: (element: HTMLElement) => boolean): Box[] {
  if (typeof document.createTreeWalker !== "function" || typeof document.createRange !== "function")
    return [];
  const areas = new Map<Element, Box>();
  const boxes: Box[] = [];
  const range = document.createRange();
  const walker = document.createTreeWalker(within, NodeFilter.SHOW_TEXT);
  let node: Node | null;
  while ((node = walker.nextNode())) {
    if (!node.nodeValue || !node.nodeValue.trim()) continue;
    const parent = node.parentElement;
    if (!parent || ignored(parent)) continue;
    if (parent.closest("script, style, template, .sr-only, [aria-hidden='true']")) continue;
    if (typeof parent.checkVisibility === "function" && !parent.checkVisibility()) continue;
    const parentRect = parent.getBoundingClientRect();
    if (parentRect.width <= 1 || parentRect.height <= 1) continue;
    const clip = shownIn(parent, areas);
    if (clip.right <= clip.left || clip.bottom <= clip.top) continue;
    range.selectNodeContents(node);
    for (const rect of Array.from(range.getClientRects())) {
      const box = common(clip, rect);
      if (box.right > box.left && box.bottom > box.top) boxes.push(box);
    }
  }
  return boxes;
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
  return queryDeepControls(document).some((control) => {
    if (ignored(control)) return false;
    const { left, right, top, bottom, width } = control.getBoundingClientRect();
    const over = width > 0 && left < box.right && right > box.left && top < box.bottom && bottom > box.top;
    // A closed menu keeps the boxes of the controls inside it.
    return over && control.checkVisibility();
  });
}
