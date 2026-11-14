import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { rolloutFeatures } from '@repo/api-contracts/product-access';
import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { AuthServicesProvider } from '@/features/auth/core/authServices';
import { useRolloutFeature } from '@/features/rollouts/useRolloutFeature';
import { signedInProductAuth } from '@test/features/auth/_testProductRuntime';

const client = new QueryClient();
const request = vi.hoisted(() => vi.fn<typeof globalThis.fetch>());

vi.mock('@/features/auth/authorizedFetch', () => ({
  createAuthorizedFetch: () => request,
}));
afterEach(() => {
  cleanup();
  client.clear();
  vi.unstubAllEnvs();
  request.mockReset();
});

function Flag() {
  return (
    <output>
      {useRolloutFeature(rolloutFeatures.codeMode) ? 'on' : 'off'}
    </output>
  );
}

it('enables local development without a request', () => {
  vi.stubEnv('DEV', true);
  render(
    <QueryClientProvider client={client}>
      <Flag />
    </QueryClientProvider>,
  );
  expect(screen.getByText('on')).toBeTruthy();
  expect(request).not.toHaveBeenCalled();
});

it('shares one authenticated request and disables the flag on revocation', async () => {
  vi.stubEnv('DEV', false);
  let resolve!: (result: Response) => void;
  request
    .mockImplementationOnce(
      () =>
        new Promise<Response>((done) => {
          resolve = done;
        }),
    )
    .mockResolvedValueOnce(Response.json([]));
  render(
    <QueryClientProvider client={client}>
      <AuthServicesProvider {...signedInProductAuth()}>
        <Flag />
        <Flag />
      </AuthServicesProvider>
    </QueryClientProvider>,
  );
  expect(screen.getAllByText('off')).toHaveLength(2);
  await waitFor(() => expect(request).toHaveBeenCalledOnce());
  expect(new URL(String(request.mock.calls[0]![0])).pathname).toBe(
    '/auth/rollouts',
  );
  resolve(Response.json(['code-mode']));
  await waitFor(() => expect(screen.getAllByText('on')).toHaveLength(2));
  await act(async () => client.invalidateQueries({ queryKey: ['rollouts'] }));
  await waitFor(() => expect(screen.getAllByText('off')).toHaveLength(2));
  expect(request).toHaveBeenCalledTimes(2);
});
