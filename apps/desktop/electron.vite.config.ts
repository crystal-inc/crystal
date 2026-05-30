import { resolve } from 'path'
import { defineConfig } from 'electron-vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { aiProxy } from '@repo/ai/vite'

export default defineConfig({
  main: {},
  preload: {},
  renderer: {
    root: resolve(__dirname, '../web'),
    // electron-vite defaults envDir to the electron project root (apps/desktop),
    // so it would miss apps/web/.env. Point it at the renderer root explicitly
    // so VITE_* keys (AI provider keys) load the same as in `pnpm web:dev`.
    envDir: resolve(__dirname, '../web'),
    resolve: {
      alias: {
        '@': resolve(__dirname, '../web/src')
      }
    },
    build: {
      rollupOptions: {
        input: resolve(__dirname, '../web/index.html')
      }
    },
    plugins: [
      tailwindcss(),
      react({
        babel: {
          plugins: ['babel-plugin-react-compiler']
        }
      }),
      aiProxy()
    ]
  }
})
