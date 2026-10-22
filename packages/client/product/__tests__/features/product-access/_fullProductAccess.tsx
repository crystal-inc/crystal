import type { ReactNode } from 'react';
import {
  ProductAccessProvider,
  type ProductRuntimeContext,
} from '@/features/product-access/ProductAccessProvider';
/** Explicit grant for isolated full UI fixtures; production reads the authenticated endpoint. */
export const FULL_PRODUCT_CONTEXT: ProductRuntimeContext = {
  kind: 'online',
  access: {
    schemaVersion: 1,
    userId: 'test-user',
    edition: 'full',
    revision: '1',
  },
};
export function FullProductAccess({ children }: { children: ReactNode }) {
  return (
    <ProductAccessProvider value={FULL_PRODUCT_CONTEXT}>
      {children}
    </ProductAccessProvider>
  );
}
