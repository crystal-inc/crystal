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
 * Headless render-engine `ExportRendererPort`. Future impl: drive a headless browser (Playwright)
 * that loads the editor's render surface, then `page.screenshot()` for PNG/JPG, `page.pdf()` for PDF,
 * and serialize the live SVG for the vector path — chained PNG→PDF for multi-page documents. A native
 * server-canvas/rasterizer (resvg/skia/sharp) is a sibling adapter behind the same port. Placeholder
 * for the real wiring (no Playwright/canvas dependency added here — capture already owns Playwright;
 * exports would reuse a managed browser behind this port).
 *
 * SKELETON: throws `not implemented`.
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
