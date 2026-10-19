import { useCallback } from 'react';
import { useWorkspaceCatalogResourceCache } from './useWorkspaceCatalogResourceCache';

export function useWorkspaceCatalogInvalidation() {
  const cache = useWorkspaceCatalogResourceCache();
  return useCallback(() => cache.invalidate(), [cache]);
}
