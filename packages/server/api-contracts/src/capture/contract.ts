import { oc } from '@orpc/contract'
import { z } from 'zod'
import { WebImportLayerTreeSchema } from '../web-import/layer-tree'
import { CaptureMetricsSchema, CaptureWarningSchema } from './diagnostics'

export const ViewportSchema = z.object({
  width: z.number().int().positive().default(1440),
  fullHeight: z.boolean().default(true),
})

export const CaptureResultSchema = z.object({
  layerTree: WebImportLayerTreeSchema,
  warnings: z.array(CaptureWarningSchema).default([]),
  metrics: CaptureMetricsSchema,
})
export type CaptureResult = z.infer<typeof CaptureResultSchema>

export const renderWebLayersContract = oc
  .input(z.object({ url: z.string().url(), viewport: ViewportSchema.default({ width: 1440, fullHeight: true }) }))
  .output(CaptureResultSchema)

export const captureContract = { renderWebLayers: renderWebLayersContract }
