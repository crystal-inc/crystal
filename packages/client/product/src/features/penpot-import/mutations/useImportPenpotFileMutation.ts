import { useMutation } from '@tanstack/react-query';
import type { WorkspaceLocation } from '@repo/workspace';
import { useWorkspaceCatalog } from '@/features/workspace-catalog';
import { importPenpotFile } from '../importPenpotFile';

export function useImportPenpotFileMutation(location: WorkspaceLocation) {
  const { catalog, mutationOptions } = useWorkspaceCatalog();
  return useMutation({
    mutationFn: (file: File) => importPenpotFile(file, { catalog, location }),
    ...mutationOptions,
  });
}
