import type { WorkspaceLocation } from '@repo/workspace';
import { ProductCapabilityUnavailableError } from '@/features/product-access/useProductAccess';
import {
  useWorkspaceCatalog,
  useWorkspaceImport,
  workspaceReferenceForCatalog,
  type ResourceOrigin,
} from '@/features/workspace-catalog';
import { useOptionalWorkspaceDocumentService } from '@/features/workspace-runtime/WorkspaceRuntimeProvider';
import { importFigFile } from '../importFigFile';

export function useImportFigFileMutation(
  location: WorkspaceLocation,
  origin: ResourceOrigin | undefined,
  onImported: (id: string) => void,
  disabled: boolean,
  onError?: (error: unknown) => void,
) {
  const context = useWorkspaceCatalog();
  const documents = useOptionalWorkspaceDocumentService();
  return useWorkspaceImport({
    location,
    origin,
    onImported,
    disabled: disabled || !documents,
    onError,
    importer: (file: File, options) => {
      if (!documents) throw new ProductCapabilityUnavailableError();
      return importFigFile(file, {
        ...options,
        documents,
        reference: (workspaceId) =>
          workspaceReferenceForCatalog(context, workspaceId, documents),
      });
    },
  });
}
