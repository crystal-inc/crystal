import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createLocalProductServices } from '@/createLocalProductServices';
import { testProductRuntimeServices } from './features/auth/_testProductRuntime';
import { createFakeWorkspaceCatalog } from './features/workspace-catalog/_fakeCatalog';

vi.mock('@/features/e2e-fixtures/E2EWorkspaceLauncher', () => ({
  E2EWorkspaceLauncher: () => <button type='button'>Open E2E workspace</button>,
}));

afterEach(() => {
  cleanup();
  vi.unstubAllEnvs();
  vi.resetModules();
  window.history.replaceState(null, '', '/');
});

describe('ProductApp E2E fixture composition', () => {
  it('keeps the E2E launcher reachable from the default Agent route', async () => {
    vi.stubEnv('VITE_E2E', 'true');
    window.history.replaceState(null, '', '/');
    const { ProductApp } = await import('@/ProductApp');
    const { catalog } = createFakeWorkspaceCatalog();
    const localServices = createLocalProductServices();

    render(
      <ProductApp
        composition={{
          screens: {},
          services: {
            ...testProductRuntimeServices,
            workspaceCatalog: {
              ...localServices.workspaceCatalog,
              createWorkspaceCatalog: async () => catalog,
            },
            workspacePreview: localServices.workspacePreview,
          },
        }}
      />,
    );

    expect(
      await screen.findByRole('region', { name: 'Start a chat' }),
    ).toBeTruthy();
    expect(
      await screen.findByRole('button', {
        name: 'Open E2E workspace',
      }),
    ).toBeTruthy();
  }, 30_000);
});
