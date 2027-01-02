import { IMPORT_ARCHIVE_LIMITS } from '@repo/shared';
import { FigImportError, type FigImportErrorCode } from './FigImportError';

/**
 * Fetches a design's pictures into `pictures`, by their names in it. One `read` answers null for
 * is left out, and its layer comes in empty with a warning. What `read` throws ends the import,
 * and so do pictures over the limit of an archive (`tooLarge`).
 */
export async function fetchPictures(
  names: Iterable<string>,
  pictures: Map<string, Blob>,
  {
    read,
    tooLarge,
    signal: given,
  }: {
    read(name: string, signal: AbortSignal): Promise<Blob | null>;
    readonly tooLarge: FigImportErrorCode;
    readonly signal: AbortSignal;
  },
): Promise<void> {
  // What ends the import ends every read still waiting, so a retry never runs beside them.
  const stop = new AbortController();
  const signal = AbortSignal.any([given, stop.signal]);
  let bytes = 0;
  for (const { size } of pictures.values()) bytes += size;
  try {
    await Promise.all(
      Array.from(names, async (name) => {
        const picture = await read(name, signal);
        if (!picture) return;
        bytes += picture.size;
        // Before it is kept, so a retry is refused as well.
        if (bytes > IMPORT_ARCHIVE_LIMITS.maxTotalExpandedBytes)
          throw new FigImportError(tooLarge, 'The pictures are over the limit');
        pictures.set(name, picture);
      }),
    );
  } catch (error) {
    stop.abort(error);
    throw error;
  }
}
