import type { SourceImportIR } from '@repo/engine/import';
import type { WriteSlices } from '@repo/workspace/operations';
import type { BackgroundTask } from '@/shared/background/backgroundTask';
import {
  runBackgroundTask,
  type BackgroundRunOptions,
  type BackgroundTaskRunner,
} from '@/shared/background/runBackgroundTask';
import {
  receiveSourceIR,
  type SourceIRNodesPart,
} from '@/shared/background/sourceIRParts';
import { FigImportError, type FigImportErrorCode } from '../FigImportError';
import type { ConvertFigFileResult } from './convertFigFile';

/**
 * Runs a conversion to the source IR in the background and rebuilds its text bodies here in
 * `slices`. Throws `FigImportError` with the code the conversion answered, or the one `failed`
 * makes of it: the converter speaks of a `.fig` file, which the user may never have had.
 */
export async function runFigConversion<Input>(
  task: BackgroundTask<Input, ConvertFigFileResult, SourceIRNodesPart>,
  input: Input,
  {
    slices,
    runner = { run: runBackgroundTask },
    failed = (code) => code,
    ...options
  }: Omit<BackgroundRunOptions, 'onPart'> & {
    readonly slices: Pick<WriteSlices, 'budgetMs' | 'yield'>;
    readonly runner?: Pick<BackgroundTaskRunner, 'run'>;
    readonly failed?: (code: FigImportErrorCode) => FigImportErrorCode;
  },
): Promise<SourceImportIR> {
  const parts = receiveSourceIR();
  const converted = await runner.run(task, input, {
    ...options,
    onPart: parts.onPart,
  });
  if (!converted.ok)
    throw new FigImportError(failed(converted.code), converted.message);
  return parts.revive(converted.ir, slices);
}
