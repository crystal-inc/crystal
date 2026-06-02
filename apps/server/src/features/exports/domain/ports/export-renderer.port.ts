import type {
  ExportFormat,
  RenderedArtifact,
  RenderTarget,
} from '../export.types'

/**
 * The render-engine seam — turns resolved {@link RenderTarget}s into {@link RenderedArtifact} bytes
 * for a given format. This is the ONLY place the rendering mechanism lives: a headless browser
 * (Playwright loading the editor's render surface, screenshot/PDF print) now; a native
 * server-canvas/rasterizer (sharp / skia / resvg) later — both implement this port, so swapping the
 * engine never touches the use-cases.
 *
 * SKELETON: interface only.
 */
export interface ExportRendererPort {
  /** Whether this engine can emit the requested format (the use-case maps `false` → `UnsupportedFormatError`). */
  supports(format: ExportFormat): boolean

  /**
   * Render the targets to bytes. One {@link RenderedArtifact} per target. Throws (→ `ExportFailedError`)
   * when the engine cannot produce output.
   */
  render(input: RenderInput): Promise<readonly RenderedArtifact[]>
}

export interface RenderInput {
  targets: readonly RenderTarget[]
  format: ExportFormat
  scale: number
  quality?: number
}
