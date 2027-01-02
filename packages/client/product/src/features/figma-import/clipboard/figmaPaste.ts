import type { SourceImportIR } from '@repo/engine/import';
import type { PastedDesign } from '@/features/import-jobs/core/pastedDesign';
import {
  runBackgroundTask,
  type BackgroundTaskRunner,
} from '@/shared/background/runBackgroundTask';
import { createTaskLimit } from '@/shared/createTaskLimit';
import { abortableWriteSlices } from '@/shared/mainThreadWriteSlices';
import {
  convertFigmaClipboardTask,
  figmaClipboardLeadTask,
} from '../background/convertFigmaClipboard';
import { runFigConversion } from '../background/runFigConversion';
import { fetchPictures } from '../fetchPictures';
import type { FigmaClipboard } from './readFigmaClipboard';

const PICTURES_AT_ONCE = 6;

/** Layers copied in Figma as a design to land: no account, Figma's own pictures included. */
export function figmaPaste(
  { archive, pictures: addresses }: FigmaClipboard,
  runner: Pick<BackgroundTaskRunner, 'run'> = { run: runBackgroundTask },
): Required<Pick<PastedDesign, 'lead' | 'convert'>> {
  return {
    // Converting says what is wrong.
    lead: runner.run(figmaClipboardLeadTask, archive, {}).catch(() => null),
    async convert(signal): Promise<SourceImportIR> {
      const limit = createTaskLimit(PICTURES_AT_ONCE);
      const pictures = new Map<string, Blob>();
      await fetchPictures(addresses.keys(), pictures, {
        read: (hash, signal) =>
          limit(() => fetchPicture(addresses.get(hash)!, signal), signal),
        tooLarge: 'figma-copy-too-large',
        signal,
      });
      return runFigConversion(
        convertFigmaClipboardTask,
        { archive, pictures },
        {
          signal,
          runner,
          slices: abortableWriteSlices(signal),
          failed: (code) =>
            code === 'limit-exceeded'
              ? 'figma-copy-too-large'
              : 'figma-copy-unreadable',
        },
      );
    },
  };
}

/** Null for one that cannot be read. */
async function fetchPicture(
  address: string,
  signal: AbortSignal,
): Promise<Blob | null> {
  try {
    const answer = await fetch(address, {
      signal,
      credentials: 'omit',
      referrerPolicy: 'no-referrer',
      redirect: 'error',
    });
    return answer.ok ? await answer.blob() : null;
  } catch {
    signal.throwIfAborted();
    return null;
  }
}
