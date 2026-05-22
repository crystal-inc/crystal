import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { setIdGenerator } from '@repo/shared';
import { nanoid } from 'nanoid';
import './index.css';
import App from './App';
import { env } from '@/env';

setIdGenerator(() => nanoid());

if (env.VITE_E2E === '1') {
  // Lazy import so the hook never lands in a production bundle. Vite
  // tree-shakes the entire `__e2e__/` subtree away when the env flag is
  // unset at build time.
  void import('@/features/text-editor/__e2e__/setupGlazeE2EHook').then((m) => {
    m.setupGlazeE2EHook();
  });
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
