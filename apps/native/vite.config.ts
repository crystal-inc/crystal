import { defineConfig } from 'vite';
import { resolve } from 'node:path';
import react, { reactCompilerPreset } from '@vitejs/plugin-react';
import babel from '@rolldown/plugin-babel';
import tailwindcss from '@tailwindcss/vite';
import { aiProxy } from '@repo/ai/vite';
import {
  viteExtensions,
  type NativeOs,
  type PlatformTarget,
} from '@repo/platform-resolution';

export function nativeTargetForMode(mode: string): PlatformTarget {
  const match = /^tauri-(macos|ios|windows|linux|android)$/.exec(mode);
  if (!match) throw new Error(`Unknown native Vite mode: ${mode}`);
  return { host: 'tauri', os: match[1] as NativeOs };
}

export default defineConfig(({ mode }) => {
  const target = nativeTargetForMode(mode);
  return {
    resolve: {
      alias: { '@': resolve(__dirname, '../../packages/client/product/src') },
      extensions: viteExtensions(target),
    },
    plugins: [
      tailwindcss(),
      react(),
      babel({ presets: [reactCompilerPreset()] }),
      aiProxy(),
    ],
    optimizeDeps: { include: ['kiwi-schema', 'pako', 'jszip'] },
    build: {
      rollupOptions: {
        output: {
          assetFileNames: (assetInfo) =>
            assetInfo.name?.endsWith('.wasm')
              ? 'assets/[name].[hash].wasm'
              : 'assets/[name].[hash][extname]',
        },
      },
    },
  };
});
