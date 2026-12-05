import type { SourceImportIR } from '@repo/engine/import';
import type { WriteSlices } from '@repo/workspace/operations';
import {
  runBackgroundTask,
  type BackgroundTaskRunner,
} from '@/shared/background/runBackgroundTask';
import { receiveSourceIR } from '@/shared/background/sourceIRParts';
import { FigImportError } from '../FigImportError';
import { assertFigInputSize } from '../parseFigFile';
import { convertFigFileTask } from './convertFigFile';

/**
 * Convert a `.fig` file to the source IR in the background and rebuild its
 * text bodies here in `slices`. An oversized file is refused before it is
 * read; the file's bytes are moved to the worker. Throws `FigImportError`
 * with the code the conversion answered.
 */
export async function convertFigFileInBackground(
  file: Blob,
  options: {
    readonly slices: Pick<WriteSlices, 'budgetMs' | 'yield'>;
    readonly signal?: AbortSignal;
    readonly runner?: Pick<BackgroundTaskRunner, 'run'>;
  },
): Promise<SourceImportIR> {
  assertFigInputSize(file.size);
  const bytes = await file.arrayBuffer();
  const runner = options.runner ?? { run: runBackgroundTask };
  const parts = receiveSourceIR();
  const converted = await runner.run(convertFigFileTask, bytes, {
    signal: options.signal,
    transfer: [bytes],
    onPart: parts.onPart,
  });
  if (!converted.ok)
    throw new FigImportError(converted.code, converted.message);
  return parts.revive(converted.ir, options.slices);
}
