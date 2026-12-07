import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, render, screen, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { SettingsBar, SettingsPage } from '@/features/settings/SettingsPage';
import { RouterProvider, useNavigation } from '@/navigation/RouterProvider';
import { TrayWindow } from '@/shared/app-shell/layouts/TrayWindow';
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

afterEach(() => {
  cleanup();
  window.history.replaceState(null, '', '/');
});

function ProfileSettingsSurface() {
  const { route } = useNavigation();
  if (route.screen !== 'settings' || route.section !== 'profile') {
    throw new Error('Expected the Profile settings route');
  }
  return (
    <TrayWindow label='Settings' sidebar={null}>
      <SettingsBar returnTo={route.returnTo} />
      <SettingsPage section={route.section} />
    </TrayWindow>
  );
}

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
  'keeps default-off privacy controls under Appearance on the Profile settings route for $kind even when cloud profile is unavailable',
  (identity) => {
    window.history.replaceState(null, '', '/settings/profile');
    const auth = signedInProductAuth();
    render(
      <QueryClientProvider client={new QueryClient()}>
        <AuthServicesProvider session={auth.session} api={auth.api}>
          <ProductAccessProvider value={identity}>
            <RouterProvider>
              <ProfileSettingsSurface />
            </RouterProvider>
          </ProductAccessProvider>
        </AuthServicesProvider>
      </QueryClientProvider>,
    );
    const settings = within(screen.getByRole('main', { name: 'Settings' }));
    const appearance = settings.getByRole('region', { name: 'Appearance' });
    const privacy = settings.getByRole('region', { name: 'Analytics privacy' });
    expect(
      appearance.compareDocumentPosition(privacy) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
    // Privacy stands directly under Appearance (4849a546a), in no section of its own.
    expect(privacy.closest('[data-settings-section]')).toBeNull();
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
