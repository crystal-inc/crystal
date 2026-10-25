import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, expect, it } from 'vitest';
import {
  WorkspaceCatalogContext,
  useWorkspaceCatalog,
  useWorkspaceCatalogResourceQuery,
} from '@/features/workspace-catalog';
import { createFakeWorkspaceCatalog } from './_fakeCatalog';
const policy = {
  networkMode: 'always',
  staleTime: Infinity,
  refetchOnWindowFocus: false,
  retry: false,
} as const;
afterEach(cleanup);
function Probe({ libraryId }: { libraryId: string }) {
  useWorkspaceCatalog();
  const query = useWorkspaceCatalogResourceQuery({
    key: ['native-row', 'same-id'],
    queryFn: async () => libraryId,
  });
  return <p>{query.data ?? 'Loading'}</p>;
}
it('never reuses resource query results from another native library with the same actor and suffix', async () => {
  const client = new QueryClient();
  const f = createFakeWorkspaceCatalog();
  const tree = (libraryId: string) => (
    <QueryClientProvider client={client}>
      <WorkspaceCatalogContext
        value={{
          status: 'ready',
          value: {
            catalog: f.catalog,
            identity: f.identity,
            origin: { kind: 'local', accountId: 'same-account', libraryId },
            scopeKey: libraryId,
            queryOptions: policy,
            mutationOptions: policy,
          },
        }}
      >
        <Probe libraryId={libraryId} />
      </WorkspaceCatalogContext>
    </QueryClientProvider>
  );
  const view = render(tree('library-a'));
  await screen.findByText('library-a');
  view.rerender(tree('library-b'));
  expect(await screen.findByText('library-b')).toBeTruthy();
  view.unmount();
  client.clear();
});
