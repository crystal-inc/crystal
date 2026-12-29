import { useQuery, type UseQueryOptions } from '@tanstack/react-query';
import { useWorkspaceCatalog } from '../context/WorkspaceCatalogContext';
import { catalogResourceKey } from './catalogQueries';

/** Resource hooks own their suffix; the catalog owns the shared cache namespace and policy. */
export function useWorkspaceCatalogResourceQuery<T>(
  input: Omit<UseQueryOptions<T, Error, T, readonly unknown[]>, 'queryKey'> & {
    key: readonly unknown[];
  },
) {
  const context = useWorkspaceCatalog();
  const { key, ...options } = input;
  return useQuery({
    ...context.queryOptions,
    ...options,
    // Last deliberately: callers cannot replace the owned namespace through spread options.
    queryKey: catalogResourceKey(context, key),
  });
}
