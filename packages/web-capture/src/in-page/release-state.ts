/** Self-contained: hosts may serialize this with fn.toString(). No runtime imports. */

/** Drop a DOM snapshot's element index and any side data it retained. */
export function releaseCaptureState(key: string): void {
  const state = globalThis as unknown as Record<string, unknown>;
  delete state[key];
  delete state[`${key}_transforms`];
  delete state[`${key}_layerJson`];
}
