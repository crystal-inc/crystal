import {
  useProductCapability,
  ProductCapabilityUnavailableError,
} from '@/features/product-access/useProductAccess';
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
  const available = useProductCapability('server-capture');
  return useWorkspaceImport({
    location,
    origin,
    onImported,
    disabled: disabled || !available,
    onError,
    importer: (input: string, options) => {
      if (!available) throw new ProductCapabilityUnavailableError();
      return importWebPage(input, options);
    },
  });
}
