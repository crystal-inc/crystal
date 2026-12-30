import type { TransformComponent } from '@repo/engine/nodes';

/** A box in its parent's space, exactly as the engine stores it. */
export type CrystalLocalBox = Pick<
  TransformComponent,
  'x' | 'y' | 'width' | 'height' | 'rotation' | 'skew' | 'flipHorizontal'
>;

/**
 * The size a text node's content lays out at inside its (resolved) box. Wrapped text never
 * extends past its box width.
 */
export interface CrystalTextExtent {
  readonly width: number;
  readonly height: number;
}

/**
 * Geometry as the editor would show it, which is not what a `.crystal` document states: a written
 * `x y w h` is only the input to auto-layout and text sizing. The resolver runs those for
 * lint, size feedback and removal geometry without waiting for a client to open the page.
 */
export interface CrystalResolvedGeometry {
  /**
   * `projected`: every box is the one the editor shows; `boxes` holds each that auto-layout and
   * text sizing moved. They need not have run where nothing can move (`statedGeometry`).
   * `stored`: nothing ran; every box is the one the document states.
   */
  readonly source: 'projected' | 'stored';
  /** Resolved local boxes, keyed by node id. A node absent here keeps its stated box. */
  readonly boxes: ReadonlyMap<string, CrystalLocalBox>;
  /** Measured content extent of each text node, at its resolved box. */
  readonly textExtents: ReadonlyMap<string, CrystalTextExtent>;
  /**
   * Text nodes measured with a stand-in face because no bytes are held for their family:
   * their extent is an estimate, not a measurement.
   */
  readonly substitutedFontIds: ReadonlySet<string>;
  /** Why a projection stopped short (stable codes), when it did. */
  readonly diagnostics: readonly string[];
}

/** No resolution: every box is the stated one and no text was measured. */
export const STORED_GEOMETRY: CrystalResolvedGeometry = {
  source: 'stored',
  boxes: new Map(),
  textExtents: new Map(),
  substitutedFontIds: new Set(),
  diagnostics: [],
};
