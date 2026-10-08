import { PenpotImportError } from './PenpotImportError';
import type { ImportWarning } from '@repo/engine/import';
import type { GeometryProjectionEnvironment } from '@repo/renderer/geometry-projection';
import type { WorkspaceCatalog, WorkspaceLocation } from '@repo/workspace';
import {
  SourceImportValidationError,
  finalizeSourceImport,
} from '@repo/workspace/operations';
import { registerImportedWorkspace } from '@/features/workspace-catalog';
import { convertPenpotFileToSourceIR } from './convertToSourceIR';
import { createPenpotImportGeometryEnvironment } from './createGeometryEnvironment';
import { parsePenpotFile } from './parsePenpotFile';

export interface PenpotImportResult {
  readonly workspaceId: string;
  readonly warnings: readonly ImportWarning[];
  readonly dispose: () => void;
}

export interface ImportPenpotFileOptions {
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
  const parsed = await parsePenpotFile(file);
  const ir = convertPenpotFileToSourceIR(
    parsed,
    options.environment ?? createPenpotImportGeometryEnvironment(),
  );
  const archiveName = file.name.replace(/\.penpot$/i, '');
  const workspaceName =
    parsed.files.length === 1
      ? parsed.files[0]!.name || archiveName
      : archiveName;
  const { workspaceId, dispose } = await registerImportedWorkspace({
    ...options,
    workspaceName,
    populate: async (doc) => {
      try {
        await finalizeSourceImport(doc, ir, { label: 'Import Penpot file' });
      } catch (error) {
        if (error instanceof SourceImportValidationError)
          throw new PenpotImportError('invalid-design', error.message, {
            cause: error,
          });
        throw error;
      }
    },
  });
  return { workspaceId, warnings: [...ir.warnings], dispose };
}
