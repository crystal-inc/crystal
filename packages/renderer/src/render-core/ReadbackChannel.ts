/**
 * The renderer → TS read-back channel contract (spec §14.2).
 *
 * Some derived geometry — text layout extents, label measurement — is computed
 * inside the Rust render core but needed back on the TS side (editor overlays,
 * container-label collision avoidance, …). This interface is that boundary.
 *
 * SKELETON ONLY: the type exists so the boundary is in the API from the start
 * and phase 6 has a concrete wiring point. There is zero implementation today —
 * {@link createStubReadbackChannel} throws for every method.
 */
export interface ReadbackChannel {
  /** Measured rendered extents of a text node, by node id. */
  textExtents(nodeId: string): Promise<{ width: number; height: number }>;

  /** Measured rendered width of a label string at a given font size. */
  measureLabel(text: string, fontSizePx: number): Promise<number>;
}

const NOT_IMPLEMENTED = 'render-core readback: not implemented until phase 6';

/**
 * Stub {@link ReadbackChannel}. Every method throws — the real channel lands in
 * phase 6. Exists so callers can type against the contract now.
 */
export function createStubReadbackChannel(): ReadbackChannel {
  return {
    textExtents(): Promise<{ width: number; height: number }> {
      throw new Error(NOT_IMPLEMENTED);
    },
    measureLabel(): Promise<number> {
      throw new Error(NOT_IMPLEMENTED);
    },
  };
}
