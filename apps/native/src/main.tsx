import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { ProductApp } from '@repo/product/ProductApp';
import { Toaster } from '@repo/ui-kit/feedback/Toaster';
import { installClientHost } from '@repo/product/platform';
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
  const host = createNativeHost({
    providerSignInPorts,
    enableBrowser: platform === 'macos',
    enableColorSampling: platform === 'macos',
    enableLocalAi:
      platform === 'macos' && import.meta.env.VITE_NATIVE_LOCAL_AI !== 'false',
  });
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
