import {
  runBackgroundTask,
  type BackgroundTaskRunner,
} from '@/shared/background/runBackgroundTask';
import { PenpotImportError } from '../PenpotImportError';
import {
  assertPenpotInputSize,
  type ParsedPenpotFile,
} from '../parsePenpotFile';
import { parsePenpotFileTask } from './parsePenpotFile';

/**
 * Parse a `.penpot` file in the background. An oversized file is refused
 * before it is read; its bytes are moved to the worker. Throws
 * `PenpotImportError` with the code the parse answered.
 */
export async function parsePenpotFileInBackground(
  file: Blob,
  options: {
    readonly signal?: AbortSignal;
    readonly runner?: Pick<BackgroundTaskRunner, 'run'>;
  } = {},
): Promise<ParsedPenpotFile> {
  assertPenpotInputSize(file.size);
  const bytes = await file.arrayBuffer();
  const runner = options.runner ?? { run: runBackgroundTask };
  const result = await runner.run(parsePenpotFileTask, bytes, {
    signal: options.signal,
    transfer: [bytes],
  });
  if (!result.ok) throw new PenpotImportError(result.code, result.message);
  return result.parsed;
}
