/**
 * Bring a row just added to a list into sight, as far as the field for the next one, which has focus,
 * stays in it.
 */
export function showRow(row: HTMLElement | undefined, within: HTMLElement) {
  row?.scrollIntoView?.({ block: "nearest" });
  const field = document.activeElement;
  if (!field || !within.contains(field)) return;
  field.scrollIntoView?.({ block: "nearest" });
  if (row) {
    const box = row.getBoundingClientRect();
    if (box.bottom <= 0 || box.top >= innerHeight) {
      row.scrollIntoView?.({ block: "nearest" });
    }
  }
}
