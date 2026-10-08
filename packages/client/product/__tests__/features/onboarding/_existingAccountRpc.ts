import { beforeEach, vi } from 'vitest';
import type { OnboardingState } from '@repo/api-contracts';
import type { apiClient as RealClient } from '@/shared/api/client';

const accountRpc = vi.hoisted(() => ({
  get: vi.fn(
    async (): Promise<OnboardingState> => ({ status: 'not_required' }),
  ),
  complete: vi.fn(),
  record: vi.fn(async () => ({ accepted: 0 })),
}));

// Substitute the external account RPCs, preserving all other product transports.
vi.mock('@/shared/api/client', async (importOriginal) => {
  const original = await importOriginal<{ apiClient: typeof RealClient }>();
  const mockedClient = new Proxy(original.apiClient, {
    get(target, property) {
      if (property === 'onboarding')
        return { get: accountRpc.get, complete: accountRpc.complete };
      if (property === 'appUsage') return { record: accountRpc.record };
      return Reflect.get(target, property);
    },
  });
  return {
    ...original,
    apiClient: mockedClient,
    createAccountApiClient: () => mockedClient,
  };
});

export { accountRpc };

beforeEach(() => {
  accountRpc.get.mockReset().mockResolvedValue({ status: 'not_required' });
  accountRpc.complete.mockReset();
  localStorage.clear();
});
