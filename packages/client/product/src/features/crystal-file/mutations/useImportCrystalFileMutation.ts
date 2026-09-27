import { useMutation } from '@tanstack/react-query';
import type { WorkspaceLocation } from '@repo/workspace';
import { useWorkspaceCatalog } from '@/features/workspace-catalog';
import { importCrystalFile } from '../importCrystalFile';

export function useImportCrystalFileMutation(location: WorkspaceLocation) {
  const { catalog, mutationOptions } = useWorkspaceCatalog();
  return useMutation({
    mutationFn: (file: File) => importCrystalFile(file, { catalog, location }),
    ...mutationOptions,
  });
}
