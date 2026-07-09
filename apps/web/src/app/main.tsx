import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { setIdGenerator } from '@repo/shared';
import { nanoid } from 'nanoid';
import './index.css';
import App from './App';
import { ApiProvider } from '@/shared/api/ApiProvider';
import { applyTauriViewportLock } from './tauriViewportLock';

setIdGenerator(() => nanoid());

// Inside the Tauri shell only: suppress webview pinch-zoom (WCAG-safe on web).
applyTauriViewportLock();

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <ApiProvider>
      <App />
    </ApiProvider>
  </StrictMode>,
);
