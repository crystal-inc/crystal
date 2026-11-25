import { MAIN_THREAD_WRITE_SLICES } from '@/shared/mainThreadWriteSlices';
import { prepareBackgroundTasks } from '@/shared/background/runBackgroundTask';
import { observeImportWarnings } from '@/features/product-analytics/core/observeImportWarnings';
import { PenpotImportError } from './PenpotImportError';
import type { ImportWarning } from '@repo/engine/import';
import type { GeometryProjectionEnvironment } from '@repo/renderer/geometry-projection';
import type { WorkspaceCatalog, WorkspaceLocation } from '@repo/workspace';
import {
  SourceImportValidationError,
  finalizeSourceImport,
} from '@repo/workspace/operations';
import {
  registerImportedWorkspace,
  type RegisterImportedWorkspaceOptions,
  type CommittedWorkspace,
} from '@/features/workspace-catalog';
import { convertPenpotFileToSourceIR } from './convertToSourceIR';
import { createPenpotImportGeometryEnvironment } from './createGeometryEnvironment';
import { parsePenpotFileInBackground } from './background/parsePenpotFileInBackground';

export interface PenpotImportResult {
  committed?: CommittedWorkspace;
  readonly workspaceId: string;
  readonly warnings: readonly ImportWarning[];
  readonly dispose: () => void;
}

export interface ImportPenpotFileOptions {
  beforeRegister?: () => void | Promise<void>;
  hosted?: RegisterImportedWorkspaceOptions['hosted'];
  assertCurrent?: () => void;
  readonly catalog: WorkspaceCatalog;
  readonly location: WorkspaceLocation;
  readonly environment?: GeometryProjectionEnvironment;
  readonly generateId?: () => string;
  readonly now?: () => number;
}

export async function importPenpotFile(
  file: File,
  options: ImportPenpotFileOptions,
): Promise<PenpotImportResult> {
  // The worker loads while the input is read or captured.
  prepareBackgroundTasks();
  options.assertCurrent?.();
  options.hosted?.runtime.scope.assertActive();
  // The archive is read in the background; the conversion measures text with
  // a DOM canvas, so it runs here.
  const parsed = await parsePenpotFileInBackground(file);
  options.assertCurrent?.();
  options.hosted?.runtime.scope.assertActive();
  const ir = convertPenpotFileToSourceIR(
    parsed,
    options.environment ?? createPenpotImportGeometryEnvironment(),
  );
  const archiveName = file.name.replace(/\.penpot$/i, '');
  const workspaceName =
    parsed.files.length === 1
      ? parsed.files[0]!.name || archiveName
      : archiveName;
  options.assertCurrent?.();
  options.hosted?.runtime.scope.assertActive();
  await options.beforeRegister?.();
  options.assertCurrent?.();
  options.hosted?.runtime.scope.assertActive();
  const { workspaceId, dispose, committed } = await registerImportedWorkspace({
    ...options,
    workspaceName,
    populate: async (doc) => {
      try {
        await finalizeSourceImport(doc, ir, {
          label: 'Import Penpot file',
          slices: MAIN_THREAD_WRITE_SLICES,
        });
      } catch (error) {
        if (error instanceof SourceImportValidationError)
          throw new PenpotImportError('invalid-design', error.message, {
            cause: error,
          });
        throw error;
      }
    },
  });
  observeImportWarnings(
    'penpot',
    ir.warnings.map((w) => ({ kind: w.feature })),
  );
  return { workspaceId, warnings: [...ir.warnings], dispose, committed };
}
