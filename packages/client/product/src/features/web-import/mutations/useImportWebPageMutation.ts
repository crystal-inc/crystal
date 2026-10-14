import type { WorkspaceLocation } from '@repo/workspace';
import {
  useWorkspaceImport,
  type ResourceOrigin,
} from '@/features/workspace-catalog';
import { importWebPage } from '../core/importWebPage';
export function useImportWebPageMutation(
  location: WorkspaceLocation,
  origin: ResourceOrigin | undefined,
  onImported: (id: string) => void,
  disabled: boolean,
  onError?: (error: unknown) => void,
) {
  return useWorkspaceImport({
    location,
    origin,
    onImported,
    disabled,
    onError,
    importer: importWebPage,
  });
}
