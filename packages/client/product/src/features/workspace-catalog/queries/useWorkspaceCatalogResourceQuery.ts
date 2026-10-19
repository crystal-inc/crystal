import { useQuery, type UseQueryOptions } from '@tanstack/react-query';
import { useWorkspaceCatalog } from '../context/WorkspaceCatalogContext';
import { workspaceCatalogQueryKeys } from './queryKeys';

/** Resource hooks own their suffix; the catalog owns the shared cache namespace and policy. */
export function useWorkspaceCatalogResourceQuery<T>(
  input: Omit<UseQueryOptions<T, Error, T, readonly unknown[]>, 'queryKey'> & {
    key: readonly unknown[];
  },
) {
  const { queryOptions } = useWorkspaceCatalog();
  const { key, ...options } = input;
  return useQuery({
    ...queryOptions,
    ...options,
    // Last deliberately: callers cannot replace the owned namespace through spread options.
    queryKey: [...workspaceCatalogQueryKeys.all, ...key],
  });
}
