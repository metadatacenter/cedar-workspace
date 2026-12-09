import { ElementRef } from "@angular/core";
import { vi } from "vitest";

/**
 * A reference to a detached dialog element whose `close` is a mock, for a component under test
 * that holds its dialog by reference but is never rendered. A spec that checks the closing passes
 * its own mock.
 */
export function dialogRef(close: () => void = vi.fn()): ElementRef<HTMLDialogElement> {
  const dialog = document.createElement("dialog");
  dialog.close = close;
  return new ElementRef(dialog);
}
