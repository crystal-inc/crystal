import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { ProductApp } from '@repo/product/ProductApp';
import { installClientHost } from '@repo/product/platform';
import '@repo/product/styles.css';
import { setIdGenerator } from '@repo/shared';
import { nanoid } from 'nanoid';
import { createNativeHost } from './host/createNativeHost';
import { invoke } from '@tauri-apps/api/core';
import { nativeProductComposition } from './productComposition';

setIdGenerator(() => nanoid());

async function startNativeApp(): Promise<void> {
  if (import.meta.env.MODE === 'e2e') {
    await import('@wdio/tauri-plugin');
  }

  const platform = await invoke<string>('host_platform');
  const cleanupHost = installClientHost(
    createNativeHost({
      enableLocalAi:
        platform === 'macos' &&
        import.meta.env.VITE_NATIVE_LOCAL_AI !== 'false',
    }),
  );
  import.meta.hot?.dispose(cleanupHost);

  createRoot(document.getElementById('root')!).render(
    <StrictMode>
      <ProductApp composition={nativeProductComposition} />
    </StrictMode>,
  );
}

void startNativeApp();
