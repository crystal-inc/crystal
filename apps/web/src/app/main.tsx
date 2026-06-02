import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { setIdGenerator } from '@repo/shared';
import { nanoid } from 'nanoid';
import './index.css';
import App from './App';
import { ApiProvider } from '@/shared/api/ApiProvider';

setIdGenerator(() => nanoid());

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <ApiProvider>
      <App />
    </ApiProvider>
  </StrictMode>,
);
