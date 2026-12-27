/** How long a change goes without an answer before the person can go on without one. */
export const overdueSave = 10_000;

/** The change a page is saving, which holds the person there until it ends or its answer is overdue. */
export class ChangeUnderWay {
  /** Ends when the change does. */
  ended: Promise<void> = Promise.resolve();
  private late: Promise<void> = Promise.resolve();

  /** A change begins, and ends when what this returns is called. */
  begin() {
    let end = () => {};
    let timer: ReturnType<typeof setTimeout> | undefined;
    this.ended = new Promise((resolve) => (end = resolve));
    this.late = new Promise((resolve) => (timer = setTimeout(resolve, overdueSave)));
    return () => {
      clearTimeout(timer);
      end();
    };
  }
  /** Whether the change ends before its answer is overdue. */
  inTime(): Promise<boolean> {
    return Promise.race([this.ended.then(() => true), this.late.then(() => false)]);
  }
}
