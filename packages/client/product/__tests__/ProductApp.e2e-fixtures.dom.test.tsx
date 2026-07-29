import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createLocalProductServices } from '@/createLocalProductServices';
import { createFakeWorkspaceCatalog } from './features/workspace-catalog/fakeCatalog';

vi.mock('@/features/e2e-fixtures/E2EFixtureLauncher', () => ({
  E2EFixtureLauncher: () => (
    <button type='button'>Open E2E fixture: single rectangle</button>
  ),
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
    catalog.destroy = vi.fn(async () => undefined);
    const localServices = createLocalProductServices();

    render(
      <ProductApp
        composition={{
          screens: {},
          services: {
            workspaceCatalog: {
              ...localServices.workspaceCatalog,
              createWorkspaceCatalog: async () => catalog,
            },
          },
        }}
      />,
    );

    expect(
      await screen.findByRole('heading', {
        name: 'What can I design for you?',
      }),
    ).toBeTruthy();
    expect(
      await screen.findByRole('button', {
        name: 'Open E2E fixture: single rectangle',
      }),
    ).toBeTruthy();
  }, 30_000);
});
