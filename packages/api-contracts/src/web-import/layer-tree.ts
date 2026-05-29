import { z } from 'zod'

export const ColorSchema = z.object({ r: z.number(), g: z.number(), b: z.number(), a: z.number() })
export const RectSchema = z.object({ x: z.number(), y: z.number(), width: z.number(), height: z.number() })

export const FillSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('solid'), color: ColorSchema }),
  z.object({ type: z.literal('image'), assetId: z.string() }),
])

const BaseNode = z.object({
  name: z.string(),
  rect: RectSchema,
  opacity: z.number().min(0).max(1).default(1),
  fills: z.array(FillSchema).default([]),
  cornerRadius: z.number().nonnegative().default(0),
})

export type WebImportLayerNode =
  | (z.infer<typeof BaseNode> & { kind: 'frame'; children: WebImportLayerNode[] })
  | (z.infer<typeof BaseNode> & { kind: 'rect' })
  | (z.infer<typeof BaseNode> & { kind: 'ellipse' })
  | (z.infer<typeof BaseNode> & { kind: 'image'; assetId: string })
  | (z.infer<typeof BaseNode> & { kind: 'svg'; svg: string })
  | (z.infer<typeof BaseNode> & {
      kind: 'text'
      text: { characters: string; fontSize: number; fontFamily: string; color: z.infer<typeof ColorSchema> }
    })

export const WebImportLayerNodeSchema: z.ZodType<WebImportLayerNode, z.ZodTypeDef, unknown> = z.lazy(() =>
  z.discriminatedUnion('kind', [
    BaseNode.extend({ kind: z.literal('frame'), children: z.array(WebImportLayerNodeSchema).default([]) }),
    BaseNode.extend({ kind: z.literal('rect') }),
    BaseNode.extend({ kind: z.literal('ellipse') }),
    BaseNode.extend({ kind: z.literal('image'), assetId: z.string() }),
    BaseNode.extend({ kind: z.literal('svg'), svg: z.string() }),
    BaseNode.extend({
      kind: z.literal('text'),
      text: z.object({ characters: z.string(), fontSize: z.number(), fontFamily: z.string(), color: ColorSchema }),
    }),
  ]),
)

export const WebImportAssetSchema = z.object({
  id: z.string(),
  dataUrl: z.string().startsWith('data:'),
})

export const WebImportLayerTreeSchema = z.object({
  root: WebImportLayerNodeSchema,
  assets: z.array(WebImportAssetSchema).default([]),
})

export type WebImportLayerTree = z.infer<typeof WebImportLayerTreeSchema>
export type WebImportAsset = z.infer<typeof WebImportAssetSchema>
