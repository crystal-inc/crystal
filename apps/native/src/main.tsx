import { createFullServicesRuntime } from './host/fullServicesRuntime';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { ProductApp } from '@repo/product/ProductApp';
import { Toaster } from '@repo/ui-kit/feedback/Toaster';
import { installClientHost, type ClientHost } from '@repo/product/platform';
import '@repo/product/styles.css';
import { setIdGenerator } from '@repo/shared';
import { nanoid } from 'nanoid';
import { receiveNativeInvitations } from './host/invitationDeepLink';
import {
  createNativeHost,
  replaceNativeNavigation,
} from './host/createNativeHost';
import { getCurrent, onOpenUrl } from '@tauri-apps/plugin-deep-link';
import { openUrl } from '@tauri-apps/plugin-opener';
import { invoke } from '@tauri-apps/api/core';
import { nativeProductComposition } from './productComposition';
import { subscribeAppUpdateNotice } from './host/appUpdateNotice';
import { env } from '@repo/product/env';

async function startLocalMcp(): Promise<ClientHost['mcp']> {
  const parameters = {
    apiOrigin: env.VITE_API_URL,
    hostOrigin: window.location.origin,
    webOrigin: import.meta.env.VITE_MCP_WEB_ORIGIN,
  };
  try {
    const result = await invoke<{
      origin: string;
      clients: { client: string; status: string }[];
    }>('local_mcp_start', parameters);
    for (const client of result.clients) {
      if (client.status === 'failed' || client.status === 'conflict')
        console.warn(
          `[crystal-native] MCP configuration ${client.status}: ${client.client}`,
        );
    }
    return {
      relayOrigin: result.origin,
      async resolveRelayOrigin() {
        const current = await invoke<{ origin: string }>(
          'local_mcp_start',
          parameters,
        );
        return current.origin;
      },
    };
  } catch (error: unknown) {
    console.warn('[crystal-native] Local MCP unavailable', error);
    return undefined;
  }
}

setIdGenerator(() => nanoid());

async function startNativeApp(): Promise<void> {
  if (import.meta.env.MODE === 'e2e') {
    await import('@wdio/tauri-plugin');
  }

  const providerSignInPorts =
    import.meta.env.MODE === 'e2e'
      ? (await import('./host/e2eProviderOpener')).createE2EProviderOpener({
          apiOrigin: import.meta.env.VITE_API_URL,
          storage: window.sessionStorage,
          ports: { openUrl: (url) => openUrl(url), onOpenUrl },
        })
      : undefined;
  const platform = await invoke<string>('host_platform');
  const enableLocalAi = platform === 'macos';
  const host = createNativeHost({
    providerSignInPorts,
    enableBrowser: platform === 'macos',
    enableLocalLibrary: platform === 'macos',
    enableColorSampling: platform === 'macos',
    enableHaptics: platform === 'macos',
    enableLocalAi,
  });
  if (enableLocalAi) {
    const fullRuntime = createFullServicesRuntime({
      async start() {
        host.mcp = await startLocalMcp();
      },
      async stop() {
        host.mcp = undefined;
        await invoke('local_mcp_stop');
      },
    });
    host.startFullServices = (signal) => fullRuntime.acquire(signal);
  }
  const cleanupHost = installClientHost(host);
  const invitationReceiver = receiveNativeInvitations({
    scheme: import.meta.env.VITE_NATIVE_AUTH_SCHEME || 'crystal-auth',
    getCurrent,
    onOpenUrl,
    deliver: (target) => replaceNativeNavigation(host.navigation, target),
  });
  let disposed = false;
  const product: { root?: ReturnType<typeof createRoot> } = {};
  import.meta.hot?.dispose(() => {
    disposed = true;
    invitationReceiver.dispose();
    product.root?.unmount();
    cleanupHost();
  });
  // Subscribe first and resolve the cold invitation before the router/auth bootstrap reads history.
  await invitationReceiver.ready;
  if (disposed) return;

  if (
    platform === 'macos' &&
    import.meta.env.PROD &&
    import.meta.env.MODE !== 'e2e'
  ) {
    void subscribeAppUpdateNotice()
      .then((cleanup) => import.meta.hot?.dispose(cleanup))
      .catch((error: unknown) =>
        console.warn('[crystal-native] update notice unavailable', error),
      );
  }

  product.root = createRoot(document.getElementById('root')!);
  product.root.render(
    <StrictMode>
      <ProductApp composition={nativeProductComposition} />
      <Toaster />
    </StrictMode>,
  );
}

void startNativeApp();
