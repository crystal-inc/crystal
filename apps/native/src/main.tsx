import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { ProductApp } from '@repo/product/ProductApp';
import { Toaster } from '@repo/ui-kit/feedback/Toaster';
import { installClientHost } from '@repo/product/platform';
import '@repo/product/styles.css';
import { setIdGenerator } from '@repo/shared';
import { nanoid } from 'nanoid';
import { createNativeHost } from './host/createNativeHost';
import { invoke } from '@tauri-apps/api/core';
import { nativeProductComposition } from './productComposition';
import { subscribeAppUpdateNotice } from './host/appUpdateNotice';
import { env } from '@repo/product/env';

async function startLocalMcp(): Promise<{ relayOrigin: string } | undefined> {
  try {
    const result = await invoke<{
      origin: string;
      clients: { client: string; status: string }[];
    }>('local_mcp_start', {
      apiOrigin: env.VITE_API_URL,
      hostOrigin: window.location.origin,
      webOrigin: import.meta.env.VITE_MCP_WEB_ORIGIN,
    });
    for (const client of result.clients) {
      if (client.status === 'failed' || client.status === 'conflict')
        console.warn(
          `[crystal-native] MCP configuration ${client.status}: ${client.client}`,
        );
    }
    return { relayOrigin: result.origin };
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

  const platform = await invoke<string>('host_platform');
  const enableLocalAi =
    platform === 'macos' && import.meta.env.VITE_NATIVE_LOCAL_AI !== 'false';
  const mcp = enableLocalAi ? await startLocalMcp() : undefined;
  const cleanupHost = installClientHost(
    createNativeHost({
      enableBrowser: platform === 'macos',
      enableColorSampling: platform === 'macos',
      enableLocalAi,
      mcp,
    }),
  );
  import.meta.hot?.dispose(cleanupHost);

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

  createRoot(document.getElementById('root')!).render(
    <StrictMode>
      <ProductApp composition={nativeProductComposition} />
      <Toaster />
    </StrictMode>,
  );
}

void startNativeApp();
