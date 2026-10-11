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

setIdGenerator(() => nanoid());

async function startNativeApp(): Promise<void> {
  if (import.meta.env.MODE === 'e2e') {
    await import('@wdio/tauri-plugin');
  }

  const platform = await invoke<string>('host_platform');
  const cleanupHost = installClientHost(
    createNativeHost({
      enableBrowser: platform === 'macos',
      enableHtmlPreview: platform === 'macos',
      enableColorSampling: platform === 'macos',
      enableLocalAi:
        platform === 'macos' &&
        import.meta.env.VITE_NATIVE_LOCAL_AI !== 'false',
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
