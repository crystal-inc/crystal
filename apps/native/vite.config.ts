import { defineConfig } from 'vite';
import { resolve } from 'node:path';
import react, { reactCompilerPreset } from '@vitejs/plugin-react';
import babel from '@rolldown/plugin-babel';
import tailwindcss from '@tailwindcss/vite';
import { aiProxy } from '@repo/ai/vite';
import {
  viteExtensions,
  type PlatformTarget,
} from '@repo/platform-resolution';

type TauriOs = 'macos' | 'ios' | 'windows' | 'linux' | 'android';

export function tauriOsForMode(mode: string): TauriOs {
  const match = /^tauri-(macos|ios|windows|linux|android)$/.exec(mode);
  if (!match) throw new Error(`Unknown native Vite mode: ${mode}`);
  return match[1] as TauriOs;
}

export function tauriTargetForMode(mode: string): PlatformTarget {
  tauriOsForMode(mode);
  return { host: 'tauri' };
}

export default defineConfig(({ mode }) => {
  const os = tauriOsForMode(mode);
  const target = tauriTargetForMode(mode);
  return {
    resolve: {
      alias: {
        '@': resolve(__dirname, '../../packages/client/product/src'),
        '@native-target': resolve(__dirname, `./src/target.${os}.ts`),
      },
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
