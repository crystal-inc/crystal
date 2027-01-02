import type { SourceImportIR } from '@repo/engine/import';
import { assertFigInputSize } from '../parseFigFile';
import { convertFigFileTask } from './convertFigFile';
import { runFigConversion } from './runFigConversion';

/**
 * Convert a `.fig` file to the source IR in the background. An oversized file is refused before
 * it is read; the file's bytes are moved to the worker.
 */
export async function convertFigFileInBackground(
  file: Blob,
  options: Pick<
    Parameters<typeof runFigConversion>[2],
    'slices' | 'signal' | 'runner'
  >,
): Promise<SourceImportIR> {
  assertFigInputSize(file.size);
  const bytes = await file.arrayBuffer();
  return runFigConversion(convertFigFileTask, bytes, {
    ...options,
    transfer: [bytes],
  });
}
