/** Terminal-only cleanup: finish every owner and preserve the first thrown value. */
export function completeChromeCleanup(steps: readonly (() => void)[]): void {
  let failed = false;
  let firstError: unknown;
  for (const cleanup of steps) {
    try {
      cleanup();
    } catch (error) {
      if (!failed) {
        failed = true;
        firstError = error;
      }
    }
  }
  if (failed) throw firstError;
}
