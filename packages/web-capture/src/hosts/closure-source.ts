/**
 * A closure as a page runs it: `await (source)(JSON.parse(argJson))`. esbuild's keepNames wraps
 * nested functions in `__name(...)`, a helper that lives in this module, not in the page; the
 * shim keeps it inside the serialized source (the server's `evaluateCaptureScript` does the same).
 */
export function closureSource(fn: (arg: never) => unknown): string {
  return shimmed(fn.toString());
}

export function shimmed(expression: string): string {
  return `((__name) => (${expression}))((target) => target)`;
}
