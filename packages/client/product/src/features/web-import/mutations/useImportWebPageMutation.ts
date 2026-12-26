import {
  useProductCapability,
  ProductCapabilityUnavailableError,
} from '@/features/product-access/useProductAccess';
import type { WorkspaceLocation } from '@repo/workspace';
import {
  useWorkspaceCatalog,
  useWorkspaceImport,
  workspaceReferenceForCatalog,
  type ResourceOrigin,
} from '@/features/workspace-catalog';
import { useOptionalWorkspaceDocumentService } from '@/features/workspace-runtime/WorkspaceRuntimeProvider';
import { getClientHost } from '@/platform';
import { nativeWebLayersRender } from '../api/nativeCapture';
import { importWebPage } from '../core/importWebPage';

/** Whether a web page can be imported here, and by whom: this device, else the server. */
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
  const browser = getClientHost().browser;
  const capturePage = browser?.capturePage;
  const available = server || !!capturePage;
  const context = useWorkspaceCatalog();
  const documents = useOptionalWorkspaceDocumentService();
  const mutation = useWorkspaceImport({
    location,
    origin,
    onImported,
    disabled: disabled || !available || !documents,
    onError,
    importer: (input: string, options) => {
      if (!documents) throw new ProductCapabilityUnavailableError();
      const fill = {
        documents,
        reference: (workspaceId: string) =>
          workspaceReferenceForCatalog(context, workspaceId, documents),
      };
      // Local capture can reach signed-in and private pages. Never retry a
      // failed local capture by handing its target to the service.
      if (capturePage)
        return importWebPage(input, {
          ...options,
          ...fill,
          render: nativeWebLayersRender(capturePage.bind(browser)),
          lookupHost: browser?.resolvePageHost?.bind(browser),
        });
      if (!server) throw new ProductCapabilityUnavailableError();
      return importWebPage(input, {
        ...options,
        ...fill,
        checkServerCaptureOrigin:
          browser?.checkServerCaptureOrigin?.bind(browser),
      });
    },
  });
  return {
    ...mutation,
    publicSitesOnly: !capturePage && !!browser?.checkServerCaptureOrigin,
  };
}
