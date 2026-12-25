import { queryOptions } from '@tanstack/react-query';
import { getOptionalClientHost } from '@/platform/clientHostRegistry';
import { ProductCapabilityUnavailableError } from '@/features/product-access/useProductAccess';
import { agentQueryKeys } from './queryKeys';

export function agentCatalogQueryOptions() {
  const host = getOptionalClientHost()?.localAi;
  return queryOptions({
    queryKey: agentQueryKeys.catalog(),
    queryFn: async ({ signal }) => {
      if (!host?.agentCatalog) throw new ProductCapabilityUnavailableError();
      return host.agentCatalog(signal);
    },
    enabled: !!host?.agentCatalog,
  });
}
