import { MAIN_THREAD_WRITE_SLICES } from '@/shared/mainThreadWriteSlices';
import { prepareBackgroundTasks } from '@/shared/background/runBackgroundTask';
import { observeImportWarnings } from '@/features/product-analytics/core/observeImportWarnings';
import {
  applyAssetRestore,
  applyPatch,
  fromWorkspace,
  MAX_CONTAINER_BYTES,
  rebaseOntoFreshDocument,
} from '@repo/crystal-format';
import { type ImportWarning } from '@repo/engine/import';
import { type WorkspaceCatalog, type WorkspaceLocation } from '@repo/workspace';
import {
  type CommittedWorkspace,
  type RegisterImportedWorkspaceOptions,
  registerImportedWorkspace,
} from '@/features/workspace-catalog';

import {
  applyRejectionWarnings,
  CrystalImportError,
  roundedGeometryWarning,
} from './crystalImportReport';
import { prepareCrystalImportInBackground } from './background/prepareCrystalImportInBackground';

export interface CrystalImportResult {
  readonly workspaceId: string;
  readonly committed?: CommittedWorkspace;
  readonly warnings: readonly ImportWarning[];
  readonly dispose: () => void;
}

export interface ImportCrystalFileOptions {
  readonly catalog: WorkspaceCatalog;
  readonly location: WorkspaceLocation;
  readonly generateId?: () => string;
  readonly now?: () => number;
  readonly hosted?: RegisterImportedWorkspaceOptions['hosted'];
  readonly assertCurrent?: RegisterImportedWorkspaceOptions['assertCurrent'];
  readonly beforeRegister?: () => Promise<void>;
}

export function crystalWorkspaceName(fileName: string): string {
  return fileName.replace(/\.crystal$/i, '') || 'Imported design';
}

/**
 * Imports a `.crystal` container as a NEW workspace. The container and its
 * design text are validated first, so a refused file creates nothing; what
 * the workspace could not take is reported as warnings instead.
 */
export async function importCrystalFile(
  file: File,
  options: ImportCrystalFileOptions,
): Promise<CrystalImportResult> {
  // The worker loads while the input is read or captured.
  prepareBackgroundTasks();
  options.assertCurrent?.();
  options.hosted?.runtime.scope.assertActive();
  // Refused before it is read: `unpack` would reject it anyway, after the whole file sat in memory.
  if (file.size > MAX_CONTAINER_BYTES) {
    throw new CrystalImportError(
      'container',
      `Not a valid .crystal file: larger than ${MAX_CONTAINER_BYTES} bytes`,
    );
  }
  const bytes = await file.arrayBuffer();
  options.assertCurrent?.();
  // Unpack, parse, the geometry count, the image plan and the diff from an
  // empty document are pure: they run in the background, and only the patch
  // and the bundle's bytes come back.
  const prepared = await prepareCrystalImportInBackground(bytes);
  options.assertCurrent?.();
  options.hosted?.runtime.scope.assertActive();

  const warnings: ImportWarning[] = [];
  const rounded = roundedGeometryWarning(prepared.roundedGeometry);
  if (rounded) warnings.push(rounded);
  await options.beforeRegister?.();
  options.assertCurrent?.();
  options.hosted?.runtime.scope.assertActive();
  const { workspaceId, dispose, committed } = await registerImportedWorkspace({
    ...options,
    workspaceName: crystalWorkspaceName(file.name),
    populate: async (doc) => {
      const missing = applyAssetRestore(doc, prepared, prepared.assets);
      for (const key of missing) {
        warnings.push({
          feature: 'Image',
          reason: `The file is missing image "${key}". Its reference was kept so you can restore the image.`,
        });
      }
      const result = await applyPatch(
        doc,
        // The new workspace holds only its default page.
        rebaseOntoFreshDocument(prepared.patchFromEmpty, fromWorkspace(doc)),
        {
          label: 'Import .crystal',
          authority: { kind: 'user' },
          slices: MAIN_THREAD_WRITE_SLICES,
        },
      );
      warnings.push(...applyRejectionWarnings(result.rejected));
    },
  });
  observeImportWarnings(
    'crystal',
    warnings.map((w) => ({ kind: w.feature })),
  );
  return { workspaceId, warnings, dispose, committed };
}
