export interface Operation {
  current(): boolean;
  finish(): void;
  fail(error: unknown): void;
  /**
   * Aborted once the operation is replaced, cancelled or disposed. A read passes it to its requests,
   * so that a read whose answer nothing will use ends. A write never does, because ending a write
   * that was sent leaves its outcome unknown without stopping the server.
   */
  readonly signal: AbortSignal;
}

/** Owns asynchronous results by scope. Replaced or disposed operations cannot change current state. */
export class OperationCoordinator<Scope extends string> {
  private readonly operations = new Map<
    Scope,
    {
      status: "pending" | "ready" | "error";
      message: string;
      controller: AbortController;
    }
  >();
  private disposed = false;
  private generation = 0;

  /** A decision may apply only to the operations that were current when it was asked. */
  checkpoint() {
    const generation = this.generation;
    return () => this.active && generation === this.generation;
  }

  begin(scope: Scope, invalidate: Scope[] = []): Operation {
    this.cancel(...invalidate);
    const state = {
      status: "pending" as "pending" | "ready" | "error",
      message: "",
      controller: new AbortController(),
    };
    this.operations.get(scope)?.controller.abort();
    if (this.disposed) state.controller.abort();
    else this.operations.set(scope, state);
    const current = () =>
      !this.disposed && this.operations.get(scope) === state;
    return {
      current,
      signal: state.controller.signal,
      finish: () => {
        if (current()) state.status = "ready";
      },
      fail: (error) => {
        if (!current()) return;
        state.status = "error";
        state.message = error instanceof Error ? error.message : String(error);
      },
    };
  }

  cancel(...scopes: Scope[]) {
    this.generation++;
    for (const scope of scopes) {
      this.operations.get(scope)?.controller.abort();
      this.operations.delete(scope);
    }
  }
  dispose() {
    this.disposed = true;
    for (const state of this.operations.values()) state.controller.abort();
    this.operations.clear();
  }
  get active() {
    return !this.disposed;
  }
  get report() {
    return [...this.operations].map(([scope, { status, message }]) => ({
      scope,
      status,
      message,
    }));
  }
}
