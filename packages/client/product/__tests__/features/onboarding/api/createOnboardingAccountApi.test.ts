import { createORPCClient } from '@orpc/client';
import { afterEach, expect, it, vi } from 'vitest';
import { createOnboardingAccountApi } from '@/features/onboarding/api/createOnboardingAccountApi';
import { signedInProductAuth } from '../../auth/_testProductRuntime';

const transport = vi.hoisted(() => ({
  call: vi.fn(async () => ({ accepted: 0 })),
  create: vi.fn(),
}));
vi.mock('@/shared/api/client', () => ({
  createAccountApiClient: (options: unknown) => {
    transport.create(options);
    return createORPCClient({ call: transport.call });
  },
}));
afterEach(() => vi.clearAllMocks());

it('exposes concrete callbacks safe for React profiling without dispatching metadata as RPC', async () => {
  const { session } = signedInProductAuth();
  const api = createOnboardingAccountApi(session, 'test-user');
  expect(transport.create).toHaveBeenCalledExactlyOnceWith({
    session,
    userId: 'test-user',
  });
  expect(typeof api).toBe('object');
  expect(typeof api.onboarding).toBe('object');
  // React 19 formats function props this way when recording a render.
  for (const callback of [
    api.recordUsage,
    api.onboarding.get,
    api.onboarding.complete,
  ]) {
    expect(() => `${callback.name}() {}`).not.toThrow();
  }
  expect(transport.call).not.toHaveBeenCalled();
  await expect(api.recordUsage({ events: [] })).resolves.toEqual({
    accepted: 0,
  });
  expect(transport.call).toHaveBeenCalledExactlyOnceWith(
    ['appUsage', 'record'],
    { events: [] },
    { context: {} },
  );
});
