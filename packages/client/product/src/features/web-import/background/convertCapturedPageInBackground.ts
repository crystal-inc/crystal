import type { SourceImportNodeTransfer } from '@repo/engine/import';
import {
  runBackgroundTask,
  type BackgroundTaskRunner,
} from '@/shared/background/runBackgroundTask';
import {
  convertCapturedPageTask,
  type CapturedPageSource,
  type ConvertedCapturedPage,
} from './convertCapturedPage';

/**
 * Convert a captured page in the background and answer it whole, its nodes
 * put back from the parts they arrived in. `source.bytes` is moved.
 */
export async function convertCapturedPageInBackground(
  source: CapturedPageSource,
  signal?: AbortSignal,
  runner: Pick<BackgroundTaskRunner, 'run'> = { run: runBackgroundTask },
): Promise<ConvertedCapturedPage> {
  const nodes: SourceImportNodeTransfer[][] = [];
  const converted = await runner.run(convertCapturedPageTask, source, {
    signal,
    transfer: source.kind === 'rpc-body' ? [source.bytes] : [],
    onPart: (part) => {
      (nodes[part.page] ??= []).push(...part.nodes);
    },
  });
  return {
    ...converted,
    ir: {
      ...converted.ir,
      pages: converted.ir.pages.map((page, index) => ({
        ...page,
        nodes: nodes[index] ?? [],
      })),
    },
  };
}
