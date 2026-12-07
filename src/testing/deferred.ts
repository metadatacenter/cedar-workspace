import { defined } from "./defined";

/** A promise with the functions that settle it, for a spec that decides when an answer arrives. */
export function deferred<T>() {
  const settle: { resolve?: (value: T) => void; reject?: (error: unknown) => void } = {};
  const promise = new Promise<T>((resolve, reject) => {
    settle.resolve = resolve;
    settle.reject = reject;
  });
  const { resolve, reject } = settle;
  // A promise runs its executor before its constructor returns, so both are set here.
  if (!resolve || !reject) throw new Error("Expected the promise to hand over its settling functions");
  return { promise, resolve, reject };
}

/**
 * An answer a mock gives when the code under test calls it, settled when the spec decides.
 *
 * `answer` is the mock's implementation. Each call creates a new promise, as a `new Promise` written
 * inside the implementation would, and `resolve` and `reject` settle the latest one. They fail the
 * test when the mock was never called, so settling the answer also checks that it was asked for.
 * `called` reports whether the mock has been called, for a spec that waits for the call.
 */
export function deferredCall<T>(description = "call") {
  let settle: { resolve: (value: T) => void; reject: (error: unknown) => void } | undefined;
  return {
    answer: () =>
      new Promise<T>((resolve, reject) => {
        settle = { resolve, reject };
      }),
    called: () => settle !== undefined,
    resolve: (value: T) => defined(settle, description).resolve(value),
    reject: (error: unknown) => defined(settle, description).reject(error),
  };
}
