import { oc } from '@orpc/contract';
import { z } from 'zod';

function providerUrl(host: string) {
  return z
    .string()
    .max(2048)
    .url()
    .refine((value) => {
      try {
        const url = new URL(value);
        return (
          url.protocol === 'https:' &&
          url.hostname === host &&
          !url.username &&
          !url.password &&
          !url.port
        );
      } catch {
        return false;
      }
    }, 'Expected a fixed-host HTTPS provider URL');
}

/** Public stock-photo metadata; downloading uses only the provider's public CDN. */
export const StockImageWireSchema = z
  .object({
    resultId: z.string().regex(/^pexels-[1-9][0-9]{0,15}$/),
    description: z.string().min(1).max(500),
    width: z.number().int().positive().safe(),
    height: z.number().int().positive().safe(),
    avgColor: z
      .string()
      .regex(/^#[0-9a-fA-F]{6}$/)
      .nullable(),
    photographer: z.string().min(1).max(120),
    photographerUrl: providerUrl('www.pexels.com'),
    pageUrl: providerUrl('www.pexels.com'),
    originalUrl: providerUrl('images.pexels.com'),
    thumbnailUrl: providerUrl('images.pexels.com'),
  })
  .strict();
export type StockImageWire = z.infer<typeof StockImageWireSchema>;

/** No document, session, provider options, URLs or headers cross this boundary. */
export const ImageSearchInputSchema = z
  .object({ query: z.string().trim().min(1).max(120) })
  .strict();
export const ImageSearchOutputSchema = z
  .object({ images: z.array(StockImageWireSchema).max(80) })
  .strict();
export const imageSearchContract = {
  search: oc.input(ImageSearchInputSchema).output(ImageSearchOutputSchema),
};
