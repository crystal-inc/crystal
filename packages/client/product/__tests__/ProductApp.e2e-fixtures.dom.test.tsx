import { createTestProductComposition } from '@test/features/product-access/_testProductComposition';
import './features/onboarding/_existingAccountRpc';
import { act, cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createTestProductServices } from '@test/features/product-access/_testProductComposition';
import { createFakeWorkspaceCatalog } from './features/workspace-catalog/_fakeCatalog';
import { signedInProductAuth } from './features/auth/_testProductRuntime';
import { createBrowserAuthSession } from '@/features/auth/authSession';
import { createPasswordAuthApi } from '@/features/auth/api/passwordAuthApi';
import {
  BASE_URL,
  createFakeAuthServer,
} from './features/auth/_fakeAuthServer';

vi.mock('@/features/e2e-fixtures/E2EWorkspaceLauncher', () => ({
  E2EWorkspaceLauncher: () => <button type='button'>Open E2E workspace</button>,
}));

afterEach(() => {
  cleanup();
  vi.unstubAllEnvs();
  vi.resetModules();
  window.history.replaceState(null, '', '/');
});

/**
 * `ProductApp` from a fresh module graph, so the `VITE_E2E` fold is evaluated under the stubbed
 * env. The fresh graph has a fresh host registry too, so the test host is installed into it first.
 */
async function freshProductApp() {
  vi.resetModules();
  await import('./_setup/clientHost');
  return (await import('@/ProductApp')).ProductApp;
}

/**
 * Returns once the E2E auth bridge's chunk has loaded AND anything waiting on it has rendered: the
 * test imports the same module the lazy loader would, from the same module graph, then yields a
 * whole task so the loader's own continuation and React's retry of the suspended boundary have
 * both run. After this, an E2E build shows the bridge's controls — so a build that does not show
 * them has not merely been asked too early.
 */
async function settleE2EAuthBridge(): Promise<void> {
  await act(async () => {
    await import('@/features/e2e-fixtures/E2EAuthBridge');
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
}

describe('ProductApp E2E fixture composition', () => {
  it('keeps the E2E launcher reachable from the default dashboard route', async () => {
    vi.stubEnv('VITE_E2E', 'true');
    window.history.replaceState(null, '', '/');
    const { ProductApp } = await import('@/ProductApp');
    const { catalog } = createFakeWorkspaceCatalog();
    const localServices = createTestProductServices();

    render(
      <ProductApp
        composition={createTestProductComposition({
          screens: {},
          services: {
            auth: signedInProductAuth(),
            agent: localServices.agent,
            workspaceCatalog: {
              ...localServices.workspaceCatalog,
              createWorkspaceCatalog: async () => catalog,
            },
            workspacePreview: localServices.workspacePreview,
          },
        })}
      />,
    );

    expect(await screen.findByRole('region', { name: 'Recents' })).toBeTruthy();
    expect(
      await screen.findByRole('button', {
        name: 'Open E2E workspace',
      }),
    ).toBeTruthy();
  }, 30_000);

  it('offers the E2E sign-in controls beside the sign-in screen of a signed-out app', async () => {
    vi.stubEnv('VITE_E2E', 'true');
    window.history.replaceState(null, '', '/');
    const ProductApp = await freshProductApp();
    const server = createFakeAuthServer();
    const localServices = createTestProductServices();

    render(
      <ProductApp
        composition={createTestProductComposition({
          screens: {},
          services: {
            auth: {
              session: createBrowserAuthSession({
                baseUrl: BASE_URL,
                fetch: server.fetch,
              }),
              api: createPasswordAuthApi({
                baseUrl: BASE_URL,
                fetch: server.fetch,
              }),
            },
            agent: localServices.agent,
            workspaceCatalog: localServices.workspaceCatalog,
            workspacePreview: localServices.workspacePreview,
          },
        })}
      />,
    );

    // Signing in is the one thing the harness must do while the boundary is still closed.
    expect(await screen.findByRole('button', { name: 'Sign in' })).toBeTruthy();
    await settleE2EAuthBridge();
    // Read without waiting: the settle alone is what brought the controls in, which is what lets
    // the build below lean on it to prove their absence.
    expect(
      screen.getByRole('button', { name: 'Sign in E2E account' }),
    ).toBeTruthy();
  }, 30_000);

  it('mounts no E2E sign-in controls outside an E2E build', async () => {
    vi.stubEnv('VITE_E2E', 'false');
    window.history.replaceState(null, '', '/');
    const ProductApp = await freshProductApp();
    const server = createFakeAuthServer();
    const localServices = createTestProductServices();

    render(
      <ProductApp
        composition={createTestProductComposition({
          screens: {},
          services: {
            auth: {
              session: createBrowserAuthSession({
                baseUrl: BASE_URL,
                fetch: server.fetch,
              }),
              api: createPasswordAuthApi({
                baseUrl: BASE_URL,
                fetch: server.fetch,
              }),
            },
            agent: localServices.agent,
            workspaceCatalog: localServices.workspaceCatalog,
            workspacePreview: localServices.workspacePreview,
          },
        })}
      />,
    );

    expect(await screen.findByRole('button', { name: 'Sign in' })).toBeTruthy();
    // Checked only once an E2E build would have drawn the controls (see the test above).
    await settleE2EAuthBridge();
    expect(
      screen.queryByRole('button', { name: 'Sign in E2E account' }),
    ).toBeNull();
  }, 30_000);
});
