import { hasProductCapability } from '@repo/api-contracts';
import { useOptionalProductRuntimeContext } from '@/features/product-access/ProductAccessProvider';
import { useDeviceAgentAvailable } from '@/features/product-access/useProductAccess';
import type { TourAccount } from './tour.types';

/** What decides which steps an account meets: its edition's capabilities and this device. */
export function useTourAccount(): TourAccount {
  const runtime = useOptionalProductRuntimeContext();
  const deviceAgent = useDeviceAgentAvailable();
  return {
    hasCapability: (capability) =>
      runtime?.kind === 'online' &&
      hasProductCapability(runtime.access, capability),
    deviceAgent,
  };
}
