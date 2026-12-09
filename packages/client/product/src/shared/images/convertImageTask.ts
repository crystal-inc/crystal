/**
 * The background task that decodes an image and encodes it again
 * (`reencodeImage`), so the editor's thread never decodes, scans or encodes
 * pixels. The input buffer is moved in and the encoded one moved back.
 *
 * The worker imports this module: it must not import the runner
 * (`convertImage` is the caller's side).
 */
import { defineBackgroundTask } from '@/shared/background/backgroundTask';
import type { ImageFit } from './imageConversionRules';
import { reencodeImage, type ReencodedImage } from './reencodeImage';

export interface ConvertImageRequest {
  readonly bytes: ArrayBuffer;
  readonly fit: ImageFit;
}

export const convertImageTask = defineBackgroundTask<
  ConvertImageRequest,
  ReencodedImage
>({
  name: 'images/convert-image',
  async run({ bytes, fit }, { signal }) {
    const output = await reencodeImage(new Uint8Array(bytes), { fit, signal });
    return {
      output,
      transfer: output.ok ? [output.bytes.buffer] : [],
    };
  },
});
