import { useMutation } from '@tanstack/react-query';
import type { WorkspaceLocation } from '@repo/workspace';
import { useWorkspaceCatalog } from '@/features/workspace-catalog';
import { importFigFile } from '../importFigFile';

export function useImportFigFileMutation(location?: WorkspaceLocation) {
  const { catalog, mutationOptions } = useWorkspaceCatalog();
  return useMutation({
    mutationFn: (file: File) => importFigFile(file, { catalog, location }),
    ...mutationOptions,
  });
}
