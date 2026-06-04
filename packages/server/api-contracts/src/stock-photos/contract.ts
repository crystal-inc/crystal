import { oc } from '@orpc/contract'
import { z } from 'zod'

export const StockPhotoOrientationSchema = z.enum(['landscape', 'portrait', 'square'])
export type StockPhotoOrientation = z.infer<typeof StockPhotoOrientationSchema>

export const StockPhotoSchema = z.object({
  url: z.string().url(),
  width: z.number().int().positive(),
  height: z.number().int().positive(),
  alt: z.string().optional(),
  provider: z.string(),
})
export type StockPhoto = z.infer<typeof StockPhotoSchema>

export const SearchStockPhotosResultSchema = z.object({
  photos: z.array(StockPhotoSchema),
})
export type SearchStockPhotosResult = z.infer<typeof SearchStockPhotosResultSchema>

export const searchStockPhotosContract = oc
  .input(
    z.object({
      query: z.string().min(1),
      orientation: StockPhotoOrientationSchema.optional(),
      perPage: z.number().int().positive().max(80).optional(),
    }),
  )
  .output(SearchStockPhotosResultSchema)

export const stockPhotosContract = { searchStockPhotos: searchStockPhotosContract }
