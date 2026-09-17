/** Host-supplied read policy shared by local product data services. */
export interface ProductQueryOptions {
  networkMode: 'online' | 'always' | 'offlineFirst';
  staleTime: number;
  refetchOnWindowFocus: boolean;
  retry: boolean | number;
}

/** Host-supplied write policy for services that expose TanStack mutations. */
export interface ProductMutationOptions {
  networkMode: 'online' | 'always' | 'offlineFirst';
  retry: boolean | number;
}
