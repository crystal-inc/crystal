import { createContext, use, type ReactNode } from 'react';
import type { ProductAccess } from '@repo/api-contracts';
export type ProductRuntimeContext =
  | { readonly kind: 'online'; readonly access: ProductAccess }
  | {
      readonly kind: 'local-library';
      readonly accountId: string;
      readonly libraryId: string;
    };
const ProductAccessContext = createContext<ProductRuntimeContext | null>(null);
export function ProductAccessProvider({
  value,
  children,
}: {
  value: ProductRuntimeContext | null;
  children: ReactNode;
}) {
  return <ProductAccessContext value={value}>{children}</ProductAccessContext>;
}
export function useOptionalProductRuntimeContext() {
  return use(ProductAccessContext);
}
export function useProductRuntimeContext() {
  const context = useOptionalProductRuntimeContext();
  if (!context) throw new Error('Product identity is unavailable');
  return context;
}
