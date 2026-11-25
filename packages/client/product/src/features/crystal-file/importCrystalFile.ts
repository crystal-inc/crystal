import { observeImportWarnings } from '@/features/product-analytics/core/observeImportWarnings';
import {
  applyPatch,
  diff,
  fromWorkspace,
  MAX_CONTAINER_BYTES,
  parse,
  restoreAssets,
  unpack,
} from '@repo/crystal-format';
import { type ImportWarning } from '@repo/engine/import';
import { type WorkspaceCatalog, type WorkspaceLocation } from '@repo/workspace';
import {
  type CommittedWorkspace,
  type RegisterImportedWorkspaceOptions,
  IMPORT_WRITE_SLICES,
  registerImportedWorkspace,
} from '@/features/workspace-catalog';

import {
  applyRejectionWarnings,
  countRoundedGeometry,
  CrystalImportError,
  parseErrorMessage,
  roundedGeometryWarning,
} from './crystalImportReport';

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
  options.assertCurrent?.();
  options.hosted?.runtime.scope.assertActive();
  // Refused before it is read: `unpack` would reject it anyway, after the whole file sat in memory.
  if (file.size > MAX_CONTAINER_BYTES) {
    throw new CrystalImportError(
      'container',
      `Not a valid .crystal file: larger than ${MAX_CONTAINER_BYTES} bytes`,
    );
  }
  const bytes = new Uint8Array(await file.arrayBuffer());
  options.assertCurrent?.();
  // Pure up to `populate` (unpack, parse, geometry count): no document is
  // touched, so these steps can run off the main thread.
  const unpacked = unpack(bytes);
  if (!unpacked.ok)
    throw new CrystalImportError(
      'container',
      `Not a valid .crystal file: ${unpacked.error}`,
    );
  options.assertCurrent?.();
  options.hosted?.runtime.scope.assertActive();
  const parsed = parse(unpacked.bundle.text, { mode: 'strict' });
  if (!parsed.ok)
    throw new CrystalImportError(
      'parse',
      parseErrorMessage(parsed.diagnostics),
      parsed.diagnostics,
    );
  // A workspace with no page is one the editor cannot open.
  if (parsed.doc.pages.length === 0)
    throw new CrystalImportError('parse', 'design.crystal has no pages');

  const warnings: ImportWarning[] = [];
  const rounded = roundedGeometryWarning(countRoundedGeometry(parsed.doc));
  if (rounded) warnings.push(rounded);
  await options.beforeRegister?.();
  options.assertCurrent?.();
  options.hosted?.runtime.scope.assertActive();
  const { workspaceId, dispose, committed } = await registerImportedWorkspace({
    ...options,
    workspaceName: crystalWorkspaceName(file.name),
    populate: async (doc) => {
      const missing = restoreAssets(doc, unpacked.bundle, parsed.doc);
      for (const key of missing) {
        warnings.push({
          feature: 'Image',
          reason: `The file is missing image "${key}". Its reference was kept so you can restore the image.`,
        });
      }
      const result = await applyPatch(
        doc,
        diff(fromWorkspace(doc), parsed.doc),
        {
          label: 'Import .crystal',
          authority: { kind: 'user' },
          slices: IMPORT_WRITE_SLICES,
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
