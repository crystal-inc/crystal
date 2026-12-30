/** Host-supplied read policy shared by local product data services. */
export interface ProductQueryOptions {
  networkMode: 'online' | 'always' | 'offlineFirst';
  staleTime: number;
  refetchOnWindowFocus: boolean;
  retry: boolean | number;
  meta?: {
    /** Every read is a request to a server, so none is repeated without need. */
    readonly remote?: boolean;
  };
}

/** Host-supplied write policy for services that expose TanStack mutations. */
export interface ProductMutationOptions {
  networkMode: 'online' | 'always' | 'offlineFirst';
  retry: boolean | number;
}
