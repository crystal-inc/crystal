import { convertFileSrc, invoke } from '@tauri-apps/api/core';
import { open, save } from '@tauri-apps/plugin-dialog';
import { writeFile } from '@tauri-apps/plugin-fs';
import type {
  ClientHost,
  LocalFileReference,
  NavigationHost,
  ToolbarGlassHost,
  ToolbarGlassMode,
} from '@repo/product/platform';
import type { SceneRasterizerHostFactoryV1 } from '@repo/renderer';
import { createTauriRenderCoreHost } from './tauriRenderCoreHost';
import { applyNativePlatformClass } from './nativePlatformClass';
import { configureTauriViewport } from './tauriViewportLock';
import { createDetachedRenderCoreHostNative } from './detached-renderer/createDetachedRenderCoreHost.native';

function createWebviewNavigation(): NavigationHost {
  return {
    currentPath: () => window.location.pathname,
    push(path) {
      window.history.pushState(null, '', path);
    },
    back() {
      window.history.back();
    },
    forward() {
      window.history.forward();
    },
    subscribe(listener) {
      window.addEventListener('popstate', listener);
      return () => window.removeEventListener('popstate', listener);
    },
  };
}

function createToolbarGlassHost(): ToolbarGlassHost {
  let viewportHeight = window.innerHeight;
  return {
    async sync(rects, nextViewportHeight) {
      viewportHeight = nextViewportHeight;
      return invoke<ToolbarGlassMode>('set_toolbar_glass_rects', {
        rects,
        viewportH: viewportHeight,
      });
    },
    async clear() {
      await invoke('set_toolbar_glass_rects', { rects: [], viewportH: viewportHeight });
    },
  };
}

async function toBytes(data: Blob | Uint8Array | string): Promise<Uint8Array> {
  if (typeof data === 'string') return new TextEncoder().encode(data);
  if (data instanceof Blob) return new Uint8Array(await data.arrayBuffer());
  return data;
}

function localFileName(path: string): string {
  return path.split(/[/\\]/).at(-1) || path;
}

async function pickLocalFiles(): Promise<readonly LocalFileReference[]> {
  try {
    const selected = await open({
      multiple: true,
      directory: false,
    });
    if (selected === null) return [];
    const paths = Array.isArray(selected) ? selected : [selected];
    return paths.map((path) => ({
      path,
      name: localFileName(path),
      previewUrl: convertFileSrc(path),
    }));
  } catch (error) {
    console.error('Native file selection failed', error);
    return [];
  }
}

interface CreateNativeHostOptions {
  readonly detachedRenderer?: SceneRasterizerHostFactoryV1;
}

export function createNativeHost(options: CreateNativeHostOptions = {}): ClientHost {
  return {
    navigation: createWebviewNavigation(),
    files: {
      pickLocalFiles,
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
      createHost: ({ onReady, onHostDead }) =>
        createTauriRenderCoreHost({
          invoke: (command, args) =>
            invoke(command, args as Parameters<typeof invoke>[1]),
          onReady,
          onHostDead,
        }),
    },
    detachedRenderer:
      options.detachedRenderer ?? createDetachedRenderCoreHostNative(),
    toolbarGlass: createToolbarGlassHost(),
    configureViewport(document) {
      const restoreViewport = configureTauriViewport(document);
      const removePlatformClass = applyNativePlatformClass(document);
      return () => {
        removePlatformClass();
        restoreViewport();
      };
    },
  };
}
