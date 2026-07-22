import { createTanstackQueryUtils } from '@orpc/tanstack-query';
import { apiClient } from './client';

/**
 * TanStack Query utilities for every backend procedure. Each proc exposes `.queryOptions(...)`,
 * `.mutationOptions(...)`, `.infiniteOptions(...)`, and `.key()` (for cache invalidation):
 *
 *   useMutation(orpc.capture.renderWebLayers.mutationOptions())
 *   useQuery(orpc.documents.list.queryOptions({ input }))
 *   queryClient.invalidateQueries({ queryKey: orpc.documents.key() })
 *
 * The single query surface every feature builds on — no per-feature client. Needs only the
 * `QueryClientProvider` from `ApiProvider`; no oRPC-specific React provider.
 */
export const orpc = createTanstackQueryUtils(apiClient);
