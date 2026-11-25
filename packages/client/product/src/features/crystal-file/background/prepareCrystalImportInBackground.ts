import type { CrystalPatch, CrystalPatchOp } from '@repo/crystal-format';
import {
  runBackgroundTask,
  type BackgroundTaskRunner,
} from '@/shared/background/runBackgroundTask';
import { CrystalImportError } from '../crystalImportReport';
import {
  prepareCrystalImportTask,
  type PreparedCrystalImport,
} from './prepareCrystalImport';

export type CrystalImportPreparation = Omit<
  Extract<PreparedCrystalImport, { ok: true }>,
  'ok'
> & {
  /** `diff(emptyDocument(), design)`: rebase it onto the workspace it fills. */
  readonly patchFromEmpty: CrystalPatch;
};

/**
 * Read a `.crystal` file up to its patch in the background (the bytes are
 * moved there). Throws `CrystalImportError` for a refused file, with the
 * code and diagnostics the task answered.
 */
export async function prepareCrystalImportInBackground(
  bytes: ArrayBuffer,
  options: {
    readonly signal?: AbortSignal;
    readonly runner?: Pick<BackgroundTaskRunner, 'run'>;
  } = {},
): Promise<CrystalImportPreparation> {
  const runner = options.runner ?? { run: runBackgroundTask };
  const ops: CrystalPatchOp[] = [];
  const prepared = await runner.run(prepareCrystalImportTask, bytes, {
    signal: options.signal,
    transfer: [bytes],
    onPart: (part) => {
      for (const op of part.ops) ops.push(op);
    },
  });
  if (!prepared.ok)
    throw new CrystalImportError(
      prepared.code,
      prepared.message,
      prepared.diagnostics,
    );
  const { ok: _ok, ...rest } = prepared;
  return { ...rest, patchFromEmpty: ops };
}
