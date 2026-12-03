import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, render, screen, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { SettingsPage } from '@/features/settings/SettingsPage';
import {
  ProductAccessProvider,
  type ProductRuntimeContext,
} from '@/features/product-access/ProductAccessProvider';
import { AuthServicesProvider } from '@/features/auth/core/authServices';
import { signedInProductAuth } from '../auth/_testProductRuntime';

// Profile service availability must not gate the separate privacy controls.
vi.mock('@/features/profile/queries/useProfile', () => ({
  useProfile: () => ({
    profile: undefined,
    isLoading: false,
    error: new Error('Profile unavailable'),
    isSaving: false,
    refetch: vi.fn(),
  }),
  useProfileData: () => ({
    data: undefined,
    isLoading: false,
    error: new Error('Profile unavailable'),
    refetch: vi.fn(),
  }),
}));

afterEach(cleanup);

const identities: readonly ProductRuntimeContext[] = [
  { kind: 'local-library', accountId: 'test-user', libraryId: 'local' },
  {
    kind: 'online',
    access: {
      schemaVersion: 1,
      userId: 'test-user',
      edition: 'pro',
      revision: '1',
    },
  },
];

it.each(identities)(
  'keeps default-off privacy controls under Appearance for $kind even when cloud profile is unavailable',
  (identity) => {
    const auth = signedInProductAuth();
    render(
      <QueryClientProvider client={new QueryClient()}>
        <AuthServicesProvider session={auth.session} api={auth.api}>
          <ProductAccessProvider value={identity}>
            <SettingsPage section='profile' />
          </ProductAccessProvider>
        </AuthServicesProvider>
      </QueryClientProvider>,
    );
    const privacy = screen.getByRole('region', { name: 'Analytics privacy' });
    // Privacy stands directly under Appearance (4849a546a), in no section of its own.
    expect(privacy.closest('[data-settings-section]')).toBeNull();
    expect(
      document
        .querySelector('[data-settings-section="appearance"]')
        ?.nextElementSibling?.contains(privacy),
    ).toBe(true);
    const share = within(privacy).getByRole('switch', {
      name: 'Share usage data',
    });
    expect(share.getAttribute('aria-checked')).toBe('false');
    expect(share).toHaveProperty('disabled', true);
    expect(
      within(privacy).getByRole('button', { name: 'Delete data' }),
    ).toBeTruthy();
  },
);
