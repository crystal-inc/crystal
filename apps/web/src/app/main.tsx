import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { setIdGenerator } from '@repo/shared/utils/id';
import { nanoid } from 'nanoid';
import './index.css';
import App from './App';

setIdGenerator(() => nanoid());

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
