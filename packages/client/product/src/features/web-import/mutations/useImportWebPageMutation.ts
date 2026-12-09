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
  return useWorkspaceImport({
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
      // A device that captures pages itself (the macOS app) always does: it costs the server
      // nothing, reaches the person's own signed-in and local pages, and is not refused as a
      // bot. The server captures only for a host without its own browser (the web app).
      if (capturePage)
        return importWebPage(input, {
          ...options,
          ...fill,
          render: nativeWebLayersRender(capturePage.bind(browser)),
          lookupHost: browser?.resolvePageHost?.bind(browser),
        });
      if (!server) throw new ProductCapabilityUnavailableError();
      // TODO: no host pre-check on the server path, so a host that does not
      // resolve fails only once the file exists. If needed, add a light server
      // `capture.checkTarget(url)` over its `resolvePublicAddresses` and call it
      // here before registering the file.
      return importWebPage(input, { ...options, ...fill });
    },
  });
}
