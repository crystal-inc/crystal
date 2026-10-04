import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import { transferableAbortController } from 'node:util';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { Profile } from '@repo/api-contracts';
import { Avatar } from '@/features/profile/avatar/Avatar';
import { AuthServicesProvider } from '@/features/auth/core/authServices';
import { signedInProductAuth } from '../../auth/_testProductRuntime';

const id = '648ea90c-59c5-41ef-b7c1-2e4816a4a8db';
const profile: Profile = {
  email: 'ada@test.dev',
  displayName: 'Ada',
  avatarUrl: 'https://provider.test/photo',
  managedAvatarId: id,
  bio: null,
  timezone: null,
  locale: 'en',
};
let created: string[], revoked: string[];
beforeEach(() => {
  created = [];
  revoked = [];
  // Node's native Request requires its native signal, rather than jsdom's AbortSignal.
  vi.stubGlobal('AbortController', function () {
    return transferableAbortController();
  });
  vi.stubGlobal(
    'fetch',
    vi.fn(
      async () =>
        new Response(new Uint8Array([1, 2, 3]), {
          headers: { 'content-type': 'image/webp' },
        }),
    ),
  );
  vi.stubGlobal(
    'URL',
    class extends URL {
      static createObjectURL() {
        const value = `blob:test-${created.length}`;
        created.push(value);
        return value;
      }
      static revokeObjectURL(value: string) {
        revoked.push(value);
      }
    },
  );
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});
function wrapper(children: React.ReactNode, queryClient: QueryClient) {
  return (
    <QueryClientProvider client={queryClient}>
      <AuthServicesProvider {...signedInProductAuth()}>
        {children}
      </AuthServicesProvider>
    </QueryClientProvider>
  );
}
it('shares authorized bytes across avatar sizes and revokes each mounted image URL', async () => {
  const queryClient = new QueryClient();
  const { container, rerender, unmount } = render(
    wrapper(
      <>
        <Avatar profile={profile} size={26} />
        <Avatar profile={profile} size={40} />
      </>,
      queryClient,
    ),
  );
  await waitFor(() => {
    const query = queryClient.getQueryState([
      'profile',
      'test-user',
      'avatar-image',
      id,
    ]);
    if (query?.error) throw query.error;
    expect(query?.status).toBe('success');
  });
  await waitFor(() =>
    expect(container.querySelectorAll('img')).toHaveLength(2),
  );
  expect(fetch).toHaveBeenCalledTimes(1);
  expect(created).toHaveLength(2);
  const request = vi.mocked(fetch).mock.calls[0]?.[0] as Request;
  expect(request.credentials).toBe('include');
  const next = {
    ...profile,
    managedAvatarId: '68d8374b-03ab-49b0-9e88-0c5d57629a07',
  };
  rerender(
    wrapper(
      <>
        <Avatar profile={next} size={26} />
        <Avatar profile={next} size={40} />
      </>,
      queryClient,
    ),
  );
  await waitFor(() => expect(created).toHaveLength(4));
  expect(revoked).toEqual(created.slice(0, 2));
  unmount();
  expect(revoked).toEqual(created);
  queryClient.clear();
});
it('never fetches an external provider URL with account credentials and falls back on image failure', () => {
  const { container } = render(
    <Avatar profile={{ ...profile, managedAvatarId: null }} size={26} />,
  );
  const image = container.querySelector('img')!;
  expect(image.src).toBe(profile.avatarUrl);
  expect(fetch).not.toHaveBeenCalled();
  fireEvent.error(image);
  expect(screen.getByRole('img', { name: 'Profile picture' }).textContent).toBe(
    'Ad',
  );
  expect(container.querySelector('img')).toBeNull();
});
it('keeps initials when the authenticated image response is not WebP', async () => {
  vi.mocked(fetch).mockResolvedValue(
    new Response('bad', { headers: { 'content-type': 'text/html' } }),
  );
  const queryClient = new QueryClient();
  render(wrapper(<Avatar profile={profile} size={26} />, queryClient));
  await waitFor(() =>
    expect(
      queryClient.getQueryState(['profile', 'test-user', 'avatar-image', id])
        ?.status,
    ).toBe('error'),
  );
  expect(screen.getByRole('img', { name: 'Profile picture' }).textContent).toBe(
    'Ad',
  );
  expect(created).toHaveLength(0);
  queryClient.clear();
});
