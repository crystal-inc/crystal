/**
 * Mount harness for the Tokens left panel.
 *
 * The panel's Team selector reads the workspace catalog, which the editor
 * acquires above the router. Tests publish a ready acquisition directly (the
 * documented `Context` escape hatch) over a real in-memory `WorkspaceDoc`, so
 * the panel is driven exactly as the editor mounts it.
 */
import type { ReactNode } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { WorkspaceDoc } from '@repo/workspace';
import {
  WorkspaceCatalogContext,
  type WorkspaceCatalogContextValue,
} from '@/features/workspace-catalog';
import { VariablesView } from '@/features/variables/panel';
import { renderWithDoc } from '../../_test-utils';
import { createFakeWorkspaceCatalog, fakeUserId } from '../workspace-catalog/_fakeCatalog';

function catalogContextValue(
  catalog: WorkspaceCatalogContextValue['catalog'],
): WorkspaceCatalogContextValue {
  return {
    catalog,
    identity: { userId: fakeUserId },
    queryOptions: {
      networkMode: 'always',
      retry: false,
      staleTime: 0,
      refetchOnWindowFocus: false,
    },
    mutationOptions: { networkMode: 'always', retry: false },
  };
}

interface RenderTokensPanelOptions {
  setup?: (doc: WorkspaceDoc) => void | Promise<void>;
  /** Omit the catalog acquisition to exercise the degraded editor path. */
  withCatalog?: boolean;
  /** Extra Teams beside the Default one, for the Team selector. */
  extraTeams?: readonly { id: string; name: string }[];
}

export async function renderTokensPanel(options: RenderTokensPanelOptions = {}) {
  const { withCatalog = true, setup, extraTeams } = options;
  const { catalog } = createFakeWorkspaceCatalog(
    extraTeams ? { extraTeams } : {},
  );
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  const Harness = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={queryClient}>
      {withCatalog ? (
        <WorkspaceCatalogContext
          value={{ status: 'ready', value: catalogContextValue(catalog) }}
        >
          {children}
        </WorkspaceCatalogContext>
      ) : (
        children
      )}
    </QueryClientProvider>
  );

  const handle = await renderWithDoc(
    <Harness>
      <VariablesView onClose={() => {}} onPopOut={() => {}} />
    </Harness>,
    setup ? { setup } : {},
  );

  return { ...handle, catalog };
}
