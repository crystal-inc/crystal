import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { setIdGenerator } from '@repo/engine/nodes'
import { nanoid } from 'nanoid'
import './index.css'
import { AppRouter } from './router'

setIdGenerator(() => nanoid())

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <AppRouter />
  </StrictMode>,
)
