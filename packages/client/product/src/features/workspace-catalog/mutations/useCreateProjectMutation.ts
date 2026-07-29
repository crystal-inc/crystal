import { useMutation } from '@tanstack/react-query';
import { createProject } from '../application/createProject';
import { useWorkspaceCatalog } from '../context/WorkspaceCatalogContext';

export function useCreateProjectMutation() {
  const { catalog, mutationOptions } = useWorkspaceCatalog();
  return useMutation({
    mutationFn: (name: string) => createProject({ catalog, name }),
    ...mutationOptions,
  });
}
