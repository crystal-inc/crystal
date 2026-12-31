import type { SourceImportIR } from '@repo/engine/import';
import { IMPORT_ARCHIVE_LIMITS } from '@repo/shared';
import type { PastedDesign } from '@/features/import-jobs/core/pastedDesign';
import {
  runBackgroundTask,
  type BackgroundTaskRunner,
} from '@/shared/background/runBackgroundTask';
import { receiveSourceIR } from '@/shared/background/sourceIRParts';
import { abortableWriteSlices } from '@/shared/mainThreadWriteSlices';
import {
  convertFigmaClipboardTask,
  figmaClipboardLeadTask,
} from '../background/convertFigmaClipboard';
import { FigImportError } from '../FigImportError';
import type { FigmaClipboard } from './readFigmaClipboard';

const PICTURES_AT_ONCE = 6;
/** Base64 characters read before the paste shows anything; a larger copy waits in a plain frame. */
const LEAD_WITHIN = 2_000_000;

/** Layers copied in Figma as a design to land: no account, Figma's own pictures included. */
export async function figmaPaste(
  { archive, pictures }: FigmaClipboard,
  runner: Pick<BackgroundTaskRunner, 'run'> = { run: runBackgroundTask },
): Promise<PastedDesign> {
  const lead =
    archive.length > LEAD_WITHIN
      ? null
      : await runner.run(figmaClipboardLeadTask, archive, {});
  return {
    source: 'figma',
    name: lead?.name || 'Figma design',
    size: lead?.size ?? { width: 1440, height: 900 },
    async convert(signal): Promise<SourceImportIR> {
      const parts = receiveSourceIR();
      const converted = await runner.run(
        convertFigmaClipboardTask,
        { archive, pictures: await fetchPictures(pictures, signal) },
        { signal, onPart: parts.onPart },
      );
      if (!converted.ok)
        // The converter speaks of a `.fig` file, which the user never had.
        throw new FigImportError(
          converted.code === 'limit-exceeded'
            ? 'figma-copy-too-large'
            : 'figma-copy-unreadable',
          converted.message,
        );
      return parts.revive(converted.ir, abortableWriteSlices(signal));
    },
  };
}

/** One that cannot be read is left out, and its layer comes in empty with a warning. */
async function fetchPictures(
  addresses: ReadonlyMap<string, string>,
  signal: AbortSignal,
): Promise<ReadonlyMap<string, Blob>> {
  const pictures = new Map<string, Blob>();
  const waiting = [...addresses];
  let bytes = 0;
  const work = async () => {
    for (let next = waiting.pop(); next; next = waiting.pop()) {
      const [hash, address] = next;
      let picture: Blob;
      try {
        const answer = await fetch(address, {
          signal,
          credentials: 'omit',
          referrerPolicy: 'no-referrer',
          redirect: 'error',
        });
        if (!answer.ok) continue;
        picture = await answer.blob();
      } catch {
        signal.throwIfAborted();
        continue;
      }
      bytes += picture.size;
      if (bytes > IMPORT_ARCHIVE_LIMITS.maxTotalExpandedBytes) {
        waiting.length = 0;
        throw new FigImportError(
          'figma-copy-too-large',
          'The copied pictures are over the limit',
        );
      }
      pictures.set(hash, picture);
    }
  };
  await Promise.all(Array.from({ length: PICTURES_AT_ONCE }, work));
  return pictures;
}
