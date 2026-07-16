import type {
  ExportFormat,
  RenderedArtifact,
  RenderTarget,
} from '../export.types'

/**
 * The render-engine seam — turns resolved {@link RenderTarget}s into {@link RenderedArtifact} bytes
 * for a given format. The ONE render mechanism behind this port is render-core's canonical export
 * channel (`export_node` / `export_node_pdf`, native render-core — the same emitter the app uses).
 * Swapping transports (in-process vs a render-core worker/service) is a new adapter behind this port;
 * the byte contract never changes, so the use-cases don't either.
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
