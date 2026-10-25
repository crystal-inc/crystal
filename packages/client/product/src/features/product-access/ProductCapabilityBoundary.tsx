import type { ReactNode } from 'react';
import type { ProductCapability } from '@repo/api-contracts';
import { useProductCapability } from './useProductAccess';
export function ProductCapabilityBoundary({
  capability,
  children,
  fallback = null,
}: {
  capability: ProductCapability;
  children: ReactNode;
  fallback?: ReactNode;
}) {
  return useProductCapability(capability) ? children : fallback;
}
export function FullAccessRequired() {
  return (
    <main>
      <p role='status'>This feature requires full access.</p>
    </main>
  );
}
