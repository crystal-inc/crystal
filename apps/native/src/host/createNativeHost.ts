import { invoke } from '@tauri-apps/api/core';
import { save } from '@tauri-apps/plugin-dialog';
import { writeFile } from '@tauri-apps/plugin-fs';
import type {
  ClientHost,
  ClientOs,
  NavigationHost,
} from '@repo/product/platform';
import { createTauriRenderCoreHost } from './tauriRenderCoreHost';
import { configureTauriViewport } from './tauriViewportLock';

type NativeOs = Exclude<ClientOs, 'browser'>;

function createWebviewNavigation(): NavigationHost {
  return {
    currentPath: () => window.location.pathname,
    push(path) {
      window.history.pushState(null, '', path);
    },
    subscribe(listener) {
      window.addEventListener('popstate', listener);
      return () => window.removeEventListener('popstate', listener);
    },
  };
}

async function toBytes(data: Blob | Uint8Array | string): Promise<Uint8Array> {
  if (typeof data === 'string') return new TextEncoder().encode(data);
  if (data instanceof Blob) return new Uint8Array(await data.arrayBuffer());
  return data;
}

export function createNativeHost({ os }: { os: NativeOs }): ClientHost {
  return {
    runtime: 'tauri',
    os,
    navigation: createWebviewNavigation(),
    files: {
      async save(data, filename) {
        try {
          const path = await save({ defaultPath: filename });
          if (!path) return 'cancelled';
          await writeFile(path, await toBytes(data));
          return 'saved';
        } catch (error) {
          console.error('Native file save failed', error);
          return 'failed';
        }
      },
    },
    renderer: {
      kind: 'native',
      createHost: ({ onHostDead }) =>
        createTauriRenderCoreHost({
          invoke: (command, args) =>
            invoke(command, args as Parameters<typeof invoke>[1]),
          onHostDead,
        }),
    },
    configureViewport: configureTauriViewport,
  };
}
