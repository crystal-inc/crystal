import {
  useProductCapability,
  ProductCapabilityUnavailableError,
} from '@/features/product-access/useProductAccess';
import type { WorkspaceLocation } from '@repo/workspace';
import {
  useWorkspaceImport,
  type ResourceOrigin,
} from '@/features/workspace-catalog';
import { getClientHost } from '@/platform';
import { nativeWebLayersRender } from '../api/nativeCapture';
import { importWebPage } from '../core/importWebPage';

/** Whether a web page can be imported here, and by whom: the server, else this device. */
export function useWebImportAvailable(): boolean {
  const server = useProductCapability('server-capture');
  return server || !!getClientHost().browser?.capturePage;
}

export function useImportWebPageMutation(
  location: WorkspaceLocation,
  origin: ResourceOrigin | undefined,
  onImported: (id: string) => void,
  disabled: boolean,
  onError?: (error: unknown) => void,
) {
  const server = useProductCapability('server-capture');
  const capturePage = getClientHost().browser?.capturePage;
  const available = server || !!capturePage;
  return useWorkspaceImport({
    location,
    origin,
    onImported,
    disabled: disabled || !available,
    onError,
    importer: (input: string, options) => {
      if (server) return importWebPage(input, options);
      if (!capturePage) throw new ProductCapabilityUnavailableError();
      return importWebPage(input, {
        ...options,
        render: nativeWebLayersRender(capturePage.bind(getClientHost().browser)),
      });
    },
  });
}
