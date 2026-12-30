import * as library from '@paper-design/shaders';
import { fetchAssetInPage, withinMs } from '@repo/web-capture';

/** What a shader draws from instead of the picture it was given. */
export interface PreparedPicture {
  /** A data URL. */
  readonly url: string;
  /** The size the shader reads it at; the pixels in `url` may be fewer. */
  readonly width: number;
  readonly height: number;
}

type Prepare = (
  file: string,
) => Promise<{ readonly blob?: Blob; readonly pngBlob?: Blob }>;

const MAX_PICTURE_BYTES = 100_000_000;
const LOAD_MS = 60_000;
/** The package never answers for a picture without a size of its own. */
const PREPARE_MS = 60_000;
/** An SVG is prepared 4096 pixels wide, more than its soft edges need. */
const MAX_KEPT_SIDE = 2048;

/** The package names each of these functions after its shader. */
function preparation(name: string): Prepare | null {
  const key = `toProcessed${name}`;
  return Object.hasOwn(library, key)
    ? (library as unknown as Record<string, Prepare>)[key]!
    : null;
}

export const preparesPicture = (name: string) => preparation(name) !== null;

/** The picture a shader works out of `image`, or null when it cannot be read. */
export async function preparePaperPicture(
  name: string,
  image: string,
): Promise<PreparedPicture | null> {
  const prepare = preparation(name);
  if (!prepare || !/^(?:https:|data:image\/)/.test(image)) return null;
  const loaded = await fetchAssetInPage({
    url: image,
    cap: MAX_PICTURE_BYTES,
    timeout: LOAD_MS,
  });
  if (!loaded) return null;
  let own: string | null = null;
  try {
    own = URL.createObjectURL(await (await fetch(loaded)).blob());
    const { blob, pngBlob } = await withinMs(
      prepare(own),
      PREPARE_MS,
      `${name} picture`,
    );
    return await kept((blob ?? pngBlob)!);
  } catch {
    return null;
  } finally {
    if (own) URL.revokeObjectURL(own);
  }
}

async function kept(blob: Blob): Promise<PreparedPicture> {
  const bitmap = await createImageBitmap(blob);
  const { width, height } = bitmap;
  const scale = MAX_KEPT_SIDE / Math.max(width, height);
  let png = blob;
  if (scale < 1) {
    const canvas = new OffscreenCanvas(
      Math.max(1, Math.round(width * scale)),
      Math.max(1, Math.round(height * scale)),
    );
    const context = canvas.getContext('2d')!;
    context.imageSmoothingQuality = 'high';
    context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    png = await canvas.convertToBlob({ type: 'image/png' });
  }
  bitmap.close();
  const url = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result as string);
    reader.onerror = () => reject(reader.error!);
    reader.readAsDataURL(png);
  });
  return { url, width, height };
}
