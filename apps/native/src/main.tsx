import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { ProductApp } from '@repo/product/ProductApp';
import { installClientHost } from '@repo/product/platform';
import '@repo/product/styles.css';
import { setIdGenerator } from '@repo/shared';
import { nanoid } from 'nanoid';
import { createNativeHost } from './host/createNativeHost';
import { readHostPlatform } from './host/hostPlatform';
import { nativeProductComposition } from './productComposition';

setIdGenerator(() => nanoid());

async function startNativeApp(): Promise<void> {
  if (import.meta.env.MODE === 'e2e') {
    await import('@wdio/tauri-plugin');
  }

  // Asked BEFORE the host is built, because which capabilities a shell has is
  // part of what it IS. One JavaScript frontend serves both Apple platforms, so
  // this is the only place the two can be told apart.
  const cleanupHost = installClientHost(createNativeHost({ platform: await readHostPlatform() }));
  import.meta.hot?.dispose(cleanupHost);

  createRoot(document.getElementById('root')!).render(
    <StrictMode>
      <ProductApp composition={nativeProductComposition} />
    </StrictMode>,
  );
}

void startNativeApp();
