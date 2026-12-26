import { signal } from "@angular/core";
import { writeRequiresRecovery } from "./write-failure";
import { Operation, OperationCoordinator } from "./operation-coordinator";

/** Owns a revision-bearing screen's reads, writes and confirmation decisions. */
export class RevisionCoordinator {
  private readonly operations = new OperationCoordinator<"read" | "write">();
  readonly phase = signal<"idle" | "read" | "write">("idle");
  readonly reloadRequired = signal(false);
  private generation = 0;
  /** `needsReload` says whether a failed write leaves the revision read before it in doubt. */
  constructor(private readonly needsReload: (error: unknown) => boolean = writeRequiresRecovery) {}
  get active() {
    return this.operations.active;
  }
  get report() {
    return {
      phase: this.phase(),
      reloadRequired: this.reloadRequired(),
      operations: this.operations.report,
    };
  }
  checkpoint() {
    const generation = this.generation;
    return () =>
      this.active && generation === this.generation && this.phase() === "idle";
  }
  /** Navigation expires decisions without clearing revision recovery or active operations. */
  invalidateDecisions() {
    this.generation++;
  }
  read() {
    return this.begin("read");
  }
  write(independent = false) {
    return this.begin("write", independent);
  }
  private begin(kind: "read" | "write", independent = false): Operation | null {
    if (
      !this.active ||
      this.phase() === "write" ||
      (kind === "write" &&
        (this.phase() !== "idle" || (!independent && this.reloadRequired())))
    )
      return null;
    this.generation++;
    const op = this.operations.begin(kind, ["read", "write"]);
    this.phase.set(kind);
    return {
      current: op.current,
      signal: op.signal,
      finish: () => {
        if (!op.current()) return;
        op.finish();
        this.phase.set("idle");
        if (kind === "read") this.reloadRequired.set(false);
      },
      fail: (error) => {
        if (!op.current()) return;
        op.fail(error);
        this.phase.set("idle");
        // Unknown write outcomes must be read back before another conditional mutation.
        if (kind === "write" && this.needsReload(error))
          this.reloadRequired.set(true);
      },
    };
  }
  dispose() {
    this.generation++;
    this.operations.dispose();
  }
  /** Rebind a live view to a new context without accepting its predecessor's results. */
  reset() {
    if (!this.active) return;
    this.generation++;
    this.operations.cancel("read", "write");
    this.phase.set("idle");
    this.reloadRequired.set(false);
  }
}
