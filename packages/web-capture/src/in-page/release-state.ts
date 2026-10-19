/** Self-contained: hosts may serialize this with fn.toString(). No runtime imports. */

/** Drop the in-page state a DOM snapshot stashed under `key` (and its transform side table). */
export function releaseCaptureState(key: string): void {
  delete (globalThis as unknown as Record<string, unknown>)[key];
  delete (globalThis as unknown as Record<string, unknown>)[
    `${key}_transforms`
  ];
}
