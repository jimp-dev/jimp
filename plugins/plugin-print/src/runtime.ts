const { WorkerGlobalScope } = globalThis as {
  WorkerGlobalScope?: abstract new () => unknown;
};

/**
 * Whether this is a browser's web worker, which loads fonts with `fetch`.
 *
 * It checks for `WorkerGlobalScope` rather than a `self` without a
 * `document`: Bun and Deno define `self` on their main thread too, and they
 * read font files from disk like Node.js.
 */
export const isWebWorker =
  typeof WorkerGlobalScope === "function" &&
  globalThis instanceof WorkerGlobalScope;
