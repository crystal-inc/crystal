import type { Logger } from 'pino'
import type { ExportFormat, RenderedArtifact } from '../../domain/export.types'
import type {
  ExportRendererPort,
  RenderInput,
} from '../../domain/ports/export-renderer.port'

export interface HeadlessExportRendererDeps {
  logger?: Logger
}

/**
 * Server-side (headless, no-display) `ExportRendererPort`. Future impl: a server
 * export JOB renders each target through render-core's CANONICAL export channel —
 * the same native render-core emitter the app uses (`export_node` for PNG/JPG,
 * `export_node_pdf` for the vector PDF; SVG stays the pure-engine serializer). ONE
 * render engine, ONE byte contract, top to bottom — not a rival renderer. render-core
 * runs headless off the input thread here exactly as it does under the native desktop
 * shell; a target's bytes are whatever that channel returns.
 *
 * SKELETON: throws `not implemented` — a clean unimplemented seam for the unmounted
 * scaffold. Wiring it (bind render-core native behind this port, emit one
 * `RenderedArtifact` per target off the canonical channel) is a later task.
 */
export function createHeadlessExportRendererAdapter(
  _deps: HeadlessExportRendererDeps,
): ExportRendererPort {
  return {
    supports(_format: ExportFormat): boolean {
      throw new Error('exportRenderer.supports: not implemented')
    },
    render(_input: RenderInput): Promise<readonly RenderedArtifact[]> {
      throw new Error('exportRenderer.render: not implemented')
    },
  }
}
