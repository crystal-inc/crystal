import {
  reportReactError,
  startApplicationAnalytics,
} from '@repo/product/observability';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { ProductApp } from '@repo/product/ProductApp';
import { Toaster } from '@repo/ui-kit/feedback/Toaster';
import { installClientHost } from '@repo/product/platform';
import '@repo/product/styles.css';
import { setIdGenerator } from '@repo/shared';
import { nanoid } from 'nanoid';
import { createWebHost } from './host/createWebHost';
import { webProductComposition } from './productComposition';

setIdGenerator(() => nanoid());
const stopAnalytics = startApplicationAnalytics({
  platform: 'web',
  build: import.meta.env.VITE_APP_BUILD || 'development',
});
import.meta.hot?.dispose(() => {
  void stopAnalytics();
});
const cleanupHost = installClientHost(createWebHost());
import.meta.hot?.dispose(cleanupHost);

createRoot(document.getElementById('root')!, {
  onCaughtError: reportReactError,
  onUncaughtError: reportReactError,
  onRecoverableError: reportReactError,
}).render(
  <StrictMode>
    <ProductApp composition={webProductComposition} />
    <Toaster />
  </StrictMode>,
);
