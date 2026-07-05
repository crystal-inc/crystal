/**
 * Task 9c.1 — the SHADOW parity CORPUS (pure data).
 *
 * The seeded set of (scene, camera) pairs the dual-render harness runs to verify
 * render-core matches PixiJS across the full drawing surface BEFORE the flip. Each
 * entry is a bench scene id (built deterministically by `buildBenchScene`) plus a
 * camera (world pan + zoom) so the harness exercises mixed content, instances,
 * effects, text, at several zoom levels and a pan. The list lives here (renderer
 * package, beside the SSIM + attribution it feeds) so the corpus, the SSIM
 * compute, and the verdict are one cohesive unit — the harness in apps/web only
 * supplies the framebuffers.
 *
 * The design intent (matrix §9c) is that REAL usage also feeds this — any opened
 * doc can be shadow-diffed — but the committed verification is this seeded corpus.
 */

/** A camera = world-space pan offset (screen px) + zoom scale. Mirrors ViewportState. */
export interface CorpusCamera {
  /** Label for the scorecard row (e.g. "fit", "zoom-1x", "pan"). */
  label: string;
  x: number;
  y: number;
  scale: number;
}

/** One corpus entry: a deterministic scene rendered at a set of cameras. */
export interface CorpusEntry {
  /** Bench scene id passed to `buildBenchScene`. */
  sceneId: string;
  /** Human label for the scorecard. */
  name: string;
  /** Cameras to capture this scene at (each becomes a scorecard row). */
  cameras: CorpusCamera[];
}

/**
 * The seeded corpus. Scenes chosen to cover the full drawing surface:
 *   - mixed-1k       — solid + gradient rects, text, nested frames, all-kinds row
 *   - instances-1k   — component-instance snapshots (the only scene exercising them)
 *   - effects-2k     — drop/inner shadow + blur (re-baseline-class fringes)
 *   - text-5k        — glyph layout + atlas (re-baseline-class glyph rasterizer)
 *   - real-file      — ~10k realistic doc (auto-layout cards + components)
 *   - parity-surface — B#4 breadth: radial/angular/diamond gradients, inside +
 *                      outside strokes, cornerSmoothing squircle, multi-fill node,
 *                      clipped frame, image node (the rest of the non-text surface)
 *
 * Cameras: a "fit" far zoom-out (whole scene, parity of bulk layout), a "zoom-1x"
 * near view (per-glyph / per-edge detail where substrate drift is most visible),
 * and a "pan" to a non-origin band (warm-tile + off-origin transform correctness).
 */
export const SHADOW_CORPUS: CorpusEntry[] = [
  {
    sceneId: 'mixed-1k',
    name: 'mixed-1k (solid+gradient+text+frames)',
    cameras: [
      { label: 'fit', x: 0, y: 0, scale: 0.12 },
      { label: 'zoom-1x', x: -40, y: -40, scale: 1 },
      { label: 'pan', x: -1400, y: -1400, scale: 0.5 },
    ],
  },
  {
    sceneId: 'instances-1k',
    name: 'instances-1k (component snapshots)',
    cameras: [
      { label: 'fit', x: 400, y: 400, scale: 0.1 },
      { label: 'zoom-1x', x: -10, y: 280, scale: 1 },
    ],
  },
  {
    sceneId: 'effects-2k',
    name: 'effects-2k (drop/inner shadow + blur)',
    cameras: [
      { label: 'fit', x: 0, y: 0, scale: 0.18 },
      { label: 'zoom-1x', x: -40, y: -40, scale: 1 },
    ],
  },
  {
    sceneId: 'text-5k',
    name: 'text-5k (glyph layout + atlas)',
    cameras: [
      { label: 'fit', x: 0, y: 0, scale: 0.12 },
      { label: 'zoom-1x', x: -40, y: -40, scale: 1 },
    ],
  },
  {
    sceneId: 'real-file',
    name: 'real-file (~10k realistic doc)',
    cameras: [
      { label: 'fit', x: 0, y: 0, scale: 0.05 },
      { label: 'zoom-1x', x: -20, y: -20, scale: 1 },
      { label: 'pan', x: -1000, y: -2000, scale: 0.5 },
    ],
  },
  {
    // B#4 — the broadened drawing-surface coverage: radial/angular/diamond
    // gradients, inside + outside strokes, cornerSmoothing squircle, a multi-fill
    // node, a clipped frame, and an image node. zoom-1x is the headline camera —
    // stroke-alignment, squircle, and clip parity are most visible per-edge there;
    // the fit camera proves the bulk-layout parity of the same band.
    sceneId: 'parity-surface',
    name: 'parity-surface (gradients/strokes/smoothing/multi-fill/clip/image)',
    cameras: [
      { label: 'zoom-1x', x: -20, y: -20, scale: 1 },
      { label: 'fit', x: 60, y: 80, scale: 0.6 },
    ],
  },
];
