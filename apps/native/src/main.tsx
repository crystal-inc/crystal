import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { ProductApp } from '@repo/product/ProductApp';
import { installClientHost } from '@repo/product/platform';
import '@repo/product/styles.css';
import { setIdGenerator } from '@repo/shared';
import { nanoid } from 'nanoid';
import { createNativeHost } from './host/createNativeHost';
import { nativeOs } from '@native-target';

setIdGenerator(() => nanoid());
const cleanupHost = installClientHost(createNativeHost({ os: nativeOs }));
import.meta.hot?.dispose(cleanupHost);

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <ProductApp />
  </StrictMode>,
);
