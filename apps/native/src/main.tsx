import {
  reportReactError,
  startApplicationAnalytics,
  configureAnalyticsRuntime,
} from '@repo/product/observability';
import { createDeviceServicesRuntime } from './host/deviceServicesRuntime';
import { StrictMode } from 'react';
import { getIdentifier } from '@tauri-apps/api/app';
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
import { invoke, rejectedCommand } from './host/invokeCommand';
import { nativeProductComposition } from './productComposition';
import { env } from '@repo/product/env';
import { beginNativeMcpHost } from './host/localMcpHost';
import {
  isDesktopPlatform,
  readNativePlatform,
} from './host/nativePlatformClass';

document.getElementById('startup-backing')?.remove();
setIdGenerator(() => nanoid());
const build = import.meta.env.VITE_APP_BUILD || 'development';
const stopAnalytics = startApplicationAnalytics({
  platform: 'unknown',
  build,
  rejectedCommand,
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
  const platform = await readNativePlatform();
  const desktop = isDesktopPlatform(platform);
  const isMacOS = platform === 'macos';
  if (desktop && !isMacOS) {
    try {
      await invoke('initialize_native_canvas');
    } catch (error) {
      const root = document.getElementById('root');
      if (root)
        root.textContent = `Crystal could not start the native canvas. ${String(error)}`;
      return;
    }
  }
  const preview = import.meta.env.VITE_CRYSTAL_PREVIEW === 'true';
  if (
    preview &&
    (!isMacOS ||
      import.meta.env.VITE_NATIVE_AUTH_SCHEME !== 'crystal-auth-dev-preview' ||
      (await getIdentifier()) !== 'com.crystal.design.preview')
  ) {
    throw new Error(
      'Crystal Preview requires its own macOS app and sign-in scheme.',
    );
  }
  const devAccount =
    import.meta.env.DEV && import.meta.env.VITE_DEV_ACCOUNT === 'true'
      ? await import('./dev/devAccount')
      : undefined;
  // On Apple the relay ships in the private helper. Other desktops can bundle it independently.
  const enableLocalAi = desktop && (await invoke<boolean>('local_ai_bundled'));
  const host = createNativeHost({
    platform,
    providerSignInPorts,
    enableBrowser: desktop,
    enableLocalLibrary: desktop,
    attachmentPicker: isMacOS ? 'combined' : desktop ? 'separate' : 'files',
    enableFileClipboard: desktop,
    enableColorSampling: desktop,
    enableBackgroundWork: isMacOS,
    enablePreviewRuntimes: desktop,
    enableNativeDiagnostics: desktop,
    enableCameraPresentation: isMacOS,
    // Signed desktop builds manage updates in the shell. The product tells
    // the reader once sign-in and onboarding are behind them.
    enableAppUpdates:
      desktop &&
      import.meta.env.PROD &&
      import.meta.env.MODE !== 'e2e' &&
      !preview,
    enableLocalAi,
  });
  const runtimePlatform = desktop || platform === 'ios' ? platform : undefined;
  if (runtimePlatform) {
    host.runtimeInfo = { platform: runtimePlatform, build };
  }
  configureAnalyticsRuntime({
    platform: runtimePlatform ?? 'unknown',
    build,
    nativeDiagnostics: host.nativeDiagnostics,
  });
  const enableMcp =
    enableLocalAi ||
    ((platform === 'windows' || platform === 'linux') &&
      (await invoke<boolean>('local_mcp_bundled')));
  if (enableMcp) {
    // Vite supplies a loopback web companion for local development. Only the
    // dev server can grant it access to the standalone desktop relay.
    const webOrigin = import.meta.env.VITE_MCP_WEB_ORIGIN;
    const allowCompanion =
      isMacOS ||
      host.sessionCarrier.kind === 'cookie' ||
      webOrigin?.startsWith('https://');
    let relay: ReturnType<typeof beginNativeMcpHost> | undefined;
    const deviceRuntime = createDeviceServicesRuntime({
      async start() {
        relay = beginNativeMcpHost({
          invoke,
          apiOrigin: env.VITE_API_URL,
          hostOrigin: window.location.origin,
          webOrigin: allowCompanion ? webOrigin : undefined,
        });
        host.mcp = relay.host;
      },
      async stop() {
        host.mcp = undefined;
        await relay?.retire();
        relay = undefined;
        await invoke('local_mcp_stop');
      },
    });
    host.startDeviceServices = (signal) => deviceRuntime.acquire(signal);
  }
  devAccount?.adaptHost(host);
  const composition =
    devAccount?.withDevAccount(nativeProductComposition) ??
    nativeProductComposition;
  const cleanupHost = installClientHost(host);
  if (
    import.meta.env.DEV &&
    import.meta.env.VITE_CRYSTAL_AGENT_CANVAS_CAPTURE === '1' &&
    isMacOS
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
