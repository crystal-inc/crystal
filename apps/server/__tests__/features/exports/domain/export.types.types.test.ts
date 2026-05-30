import { expectTypeOf } from 'vitest'
import type {
  ExportFormat,
  ExportId,
  ExportRequest,
  ExportResult,
  RenderedArtifact,
} from '@/features/exports/domain/export.types'
import type { ExportRendererPort } from '@/features/exports/domain/ports/export-renderer.port'

// Branded ids reject raw strings.
expectTypeOf<string>().not.toMatchTypeOf<ExportId>()
expectTypeOf<ExportId>().toMatchTypeOf<string>()

// The supported formats are a closed union.
expectTypeOf<ExportFormat>().toEqualTypeOf<'png' | 'svg' | 'pdf' | 'jpg'>()

// A request carries targets + format + scale.
expectTypeOf<ExportRequest>().toHaveProperty('format').toEqualTypeOf<ExportFormat>()
expectTypeOf<ExportRequest>().toHaveProperty('scale').toEqualTypeOf<number>()

// The renderer turns targets into artifact bytes; the engine is the only thing that touches bytes.
expectTypeOf<ExportRendererPort['render']>().returns.resolves.toEqualTypeOf<readonly RenderedArtifact[]>()
expectTypeOf<ExportRendererPort['supports']>().parameters.toEqualTypeOf<[ExportFormat]>()
expectTypeOf<RenderedArtifact>().toHaveProperty('bytes').toEqualTypeOf<Uint8Array>()

// The result carries download refs (not bytes) + a lifecycle status.
expectTypeOf<ExportResult>().toHaveProperty('downloads')
expectTypeOf<ExportResult>()
  .toHaveProperty('status')
  .toEqualTypeOf<'pending' | 'rendering' | 'ready' | 'failed'>()
