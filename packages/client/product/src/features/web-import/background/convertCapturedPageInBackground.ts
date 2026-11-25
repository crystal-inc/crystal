import { reviveSourceIRSteps, type SourceImportIR } from '@repo/engine/import';
import {
  runStepsInSlices,
  type WriteSlices,
} from '@repo/workspace/operations';
import {
  runBackgroundTask,
  type BackgroundTaskRunner,
} from '@/shared/background/runBackgroundTask';
import { receiveSourceIR } from '@/shared/background/sourceIRParts';
import {
  convertCapturedPageTask,
  type ConvertCapturedPageRequest,
  type ConvertedCapturedPage,
} from './convertCapturedPage';

export type CapturedPageImport =
  | ({ readonly ok: true; readonly ir: SourceImportIR } & Pick<
      ConvertedCapturedPage,
      'warnings'
    >)
  | { readonly ok: false; readonly problem: 'layer-tree' | 'source-ir' };

/**
 * Convert a captured page in the background, put its nodes back from the
 * parts they arrived in, and rebuild its text bodies here in `slices`.
 * An `rpc-body` source's bytes are moved.
 */
export async function convertCapturedPageInBackground(
  request: ConvertCapturedPageRequest,
  options: {
    readonly slices: Pick<WriteSlices, 'budgetMs' | 'yield'>;
    readonly signal?: AbortSignal;
    readonly runner?: Pick<BackgroundTaskRunner, 'run'>;
  },
): Promise<CapturedPageImport> {
  const runner = options.runner ?? { run: runBackgroundTask };
  const parts = receiveSourceIR();
  const { source } = request;
  const converted = await runner.run(convertCapturedPageTask, request, {
    signal: options.signal,
    transfer: source.kind === 'rpc-body' ? [source.bytes] : [],
    onPart: parts.onPart,
  });
  if (!converted.ok) return converted;
  const ir = await runStepsInSlices(
    reviveSourceIRSteps(parts.assemble(converted.ir)),
    options.slices,
  );
  return { ok: true, warnings: converted.warnings, ir };
}
