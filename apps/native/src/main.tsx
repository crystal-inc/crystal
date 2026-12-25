import {
  reportReactError,
  startApplicationAnalytics,
  configureAnalyticsRuntime,
} from '@repo/product/observability';
import { createDeviceServicesRuntime } from './host/deviceServicesRuntime';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { ProductApp } from '@repo/product/ProductApp';
import { Toaster } from '@repo/ui-kit/feedback/Toaster';
import { installClientHost } from '@repo/product/platform';
import '@repo/product/styles.css';
import { setIdGenerator } from '@repo/shared';
import { nanoid } from 'nanoid';
import {
  nativeLinkTarget,
  receiveNativeInvitations,
} from './host/invitationDeepLink';
import {
  createNativeHost,
  replaceNativeNavigation,
} from './host/createNativeHost';
import { getCurrent, onOpenUrl } from '@tauri-apps/plugin-deep-link';
import { openUrl } from '@tauri-apps/plugin-opener';
import { invoke } from '@tauri-apps/api/core';
import { nativeProductComposition } from './productComposition';
import { env } from '@repo/product/env';
import { startNativeMcpHost } from './host/localMcpHost';

setIdGenerator(() => nanoid());
const stopAnalytics = startApplicationAnalytics({
  platform: 'unknown',
  build: import.meta.env.VITE_APP_BUILD || 'development',
});
import.meta.hot?.dispose(() => {
  void stopAnalytics();
});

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
  // A build without the Local AI helper (no private server checkout) offers no AI or MCP.
  const enableLocalAi =
    platform === 'macos' && (await invoke<boolean>('local_ai_bundled'));
  const host = createNativeHost({
    providerSignInPorts,
    enableBrowser: platform === 'macos',
    enableLocalLibrary: platform === 'macos',
    enableMixedFilePicker: platform === 'macos',
    enableFileClipboard: platform === 'macos',
    enableColorSampling: platform === 'macos',
    enableBackgroundWork: platform === 'macos',
    enablePreviewRuntimes: platform === 'macos',
    enableNativeDiagnostics: platform === 'macos',
    enableCameraPresentation: platform === 'macos',
    // A packaged macOS release installs its own updates; the product tells
    // the reader once sign-in and onboarding are behind them.
    enableAppUpdates:
      platform === 'macos' &&
      import.meta.env.PROD &&
      import.meta.env.MODE !== 'e2e',
    enableLocalAi,
  });
  host.runtimeInfo = {
    platform: platform === 'macos' ? 'macos' : 'ios',
    build: import.meta.env.VITE_APP_BUILD || 'development',
  };
  configureAnalyticsRuntime({
    ...host.runtimeInfo,
    nativeDiagnostics: host.nativeDiagnostics,
  });
  if (enableLocalAi) {
    const deviceRuntime = createDeviceServicesRuntime({
      async start() {
        host.mcp = await startNativeMcpHost({
          invoke,
          apiOrigin: env.VITE_API_URL,
          hostOrigin: window.location.origin,
          webOrigin: import.meta.env.VITE_MCP_WEB_ORIGIN,
        });
      },
      async stop() {
        host.mcp = undefined;
        await invoke('local_mcp_stop');
      },
    });
    host.startDeviceServices = (signal) => deviceRuntime.acquire(signal);
  }
  // `pnpm native:dev` without a server: one fixed signed-in account (src/dev/devAccount.ts).
  const devAccount =
    import.meta.env.DEV && import.meta.env.VITE_DEV_ACCOUNT === 'true'
      ? await import('./dev/devAccount')
      : undefined;
  devAccount?.adaptHost(host);
  const composition =
    devAccount?.withDevAccount(nativeProductComposition) ??
    nativeProductComposition;
  const cleanupHost = installClientHost(host);
  if (
    import.meta.env.DEV &&
    import.meta.env.VITE_CRYSTAL_AGENT_CANVAS_CAPTURE === '1' &&
    platform === 'macos'
  ) {
    void import('./dev/agentCanvasCapture').then(
      ({ startAgentCanvasCapture }) => startAgentCanvasCapture(),
    );
  }
  const invitationReceiver = receiveNativeInvitations({
    scheme: import.meta.env.VITE_NATIVE_AUTH_SCHEME || 'crystal-auth',
    // Invitations, and the mailed confirm / reset links the server hands to the app.
    target: nativeLinkTarget,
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

  product.root = createRoot(document.getElementById('root')!, {
    onCaughtError: reportReactError,
    onUncaughtError: reportReactError,
    onRecoverableError: reportReactError,
  });
  product.root.render(
    <StrictMode>
      <ProductApp composition={composition} />
      <Toaster />
    </StrictMode>,
  );
}

void startNativeApp();
