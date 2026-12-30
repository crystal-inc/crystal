import { IMPORT_ARCHIVE_LIMITS } from '@repo/shared';
import { abortableWriteSlices } from '@/shared/mainThreadWriteSlices';
import {
  recordMissingAssets,
  applyPatch,
  fromWorkspace,
  holdsOnlyPages,
  rebaseAlongside,
  rebaseOntoFreshDocument,
  type CrystalDocument,
  type CrystalPatch,
} from '@repo/crystal-format';
import type { ImportWarning } from '@repo/engine/import';
import {
  createFileWithImport,
  importIntoNewFile,
  type CreateFileDeps,
  type ImportIntoNewFileDeps,
  type NewFileImport,
  type NewFileImportResult,
} from '@/features/import-jobs/core/importIntoNewFile';
import {
  applyRejectionWarnings,
  CrystalImportError,
  roundedGeometryWarning,
} from './crystalImportReport';
import {
  prepareCrystalImportInBackground,
  type CrystalImportPreparation,
} from './background/prepareCrystalImportInBackground';

export type CrystalImportResult = NewFileImportResult;
export type ImportCrystalFileOptions = ImportIntoNewFileDeps;
export type CreateCrystalWorkspaceOptions = CreateFileDeps;

export function crystalWorkspaceName(fileName: string): string {
  return fileName.replace(/\.crystal$/i, '') || 'Imported design';
}

/**
 * Imports a `.crystal` container as a NEW workspace, as a web page is
 * imported (`importIntoNewFile`): the file opens at once and the container is
 * read in the background and written in. A file over the container limit is
 * refused before any file exists; a container that cannot be read keeps the
 * file, with a retry. What the workspace could not take goes to analytics.
 */
export function importCrystalFile(
  file: File,
  options: ImportCrystalFileOptions,
  creationOrigin?: 'welcome',
): Promise<CrystalImportResult> {
  return importIntoNewFile(
    { ...crystalFileImport(file), creationOrigin },
    options,
  );
}

/**
 * Creates a NEW workspace holding a `.crystal` container, read before the
 * workspace exists so a refused file creates nothing (a Duplicate, a prepared
 * benchmark). What the workspace could not take is answered as warnings.
 */
export function createWorkspaceFromCrystalFile(
  file: File,
  options: CreateCrystalWorkspaceOptions,
) {
  return createFileWithImport(crystalFileImport(file), options);
}

function crystalFileImport(
  file: File,
): NewFileImport<CrystalImportPreparation> {
  return {
    source: 'crystal',
    workspaceName: crystalWorkspaceName(file.name),
    // Refused before it is read: `unpack` would reject it anyway, after the whole file sat in memory.
    admit: () => {
      if (file.size > IMPORT_ARCHIVE_LIMITS.maxInputBytes)
        throw new CrystalImportError(
          'too-large',
          `Not a valid .crystal file: larger than ${IMPORT_ARCHIVE_LIMITS.maxInputBytes} bytes`,
        );
    },
    // Unpack, parse, the geometry count, the image plan and the diff from an
    // empty document run in the background; each attempt reads the file again.
    prepare: async (signal) =>
      prepareCrystalImportInBackground(await file.arrayBuffer(), { signal }),
    prepareFailure: (error) =>
      error instanceof CrystalImportError
        ? error.code === 'too-large'
          ? 'too-large'
          : 'invalid-page'
        : 'conversion-failed',
    write: async (doc, prepared, signal, { untouchedPages }) => {
      signal.throwIfAborted();
      const warnings: ImportWarning[] = [];
      const rounded = roundedGeometryWarning(prepared.roundedGeometry);
      if (rounded) warnings.push(rounded);
      const slices = abortableWriteSlices(signal);
      const missing = recordMissingAssets(doc, prepared.assets);
      for (const key of missing) {
        warnings.push({
          feature: 'Image',
          reason: `The file is missing image "${key}". Its reference was kept so you can restore the image.`,
        });
      }
      const result = await applyPatch(
        doc,
        intoFile(prepared.patchFromEmpty, fromWorkspace(doc), untouchedPages),
        {
          label: 'Import .crystal',
          authority: { kind: 'user' },
          slices,
          stageImportResources: () =>
            doc.stageImportResources(
              {
                fonts: prepared.fonts,
                images: Array.from(prepared.images, ([id, bytes]) => ({
                  id,
                  bytes,
                })),
              },
              slices,
            ),
        },
      );
      warnings.push(...applyRejectionWarnings(result.rejected));
      return warnings;
    },
  };
}

/**
 * The design as a patch to the file as it now is: in place of a file nobody
 * has touched, else beside what the file holds, dropping only the pages it
 * was created with that are still untouched.
 */
function intoFile(
  patchFromEmpty: CrystalPatch,
  current: CrystalDocument,
  untouchedPages: readonly string[],
): CrystalPatch {
  const untouched = new Set(untouchedPages);
  if (
    holdsOnlyPages(current) &&
    current.pages.every((page) => untouched.has(page.id))
  )
    return rebaseOntoFreshDocument(patchFromEmpty, current);
  const patch = rebaseAlongside(patchFromEmpty, current);
  const added = new Set(
    patch.flatMap((op) =>
      op.op === 'page' && op.action === 'add' ? [op.id] : [],
    ),
  );
  if (added.size === 0) return patch;
  return [
    ...patch,
    ...[...untouched]
      .filter((id) => !added.has(id))
      .map((id) => ({ op: 'page' as const, action: 'remove' as const, id })),
  ];
}
