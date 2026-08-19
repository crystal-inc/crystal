import { invoke } from '@tauri-apps/api/core';
import { save } from '@tauri-apps/plugin-dialog';
import { writeFile } from '@tauri-apps/plugin-fs';
import type {
  ClientHost,
  NavigationHost,
  ToolbarGlassHost,
  ToolbarGlassMode,
} from '@repo/product/platform';
import type { SceneRasterizerHostFactoryV1 } from '@repo/renderer';
import { createAgentProcessHost } from './agentProcess';
import { createLocalBridgeHost } from './localBridge';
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

interface CreateNativeHostOptions {
  readonly detachedRenderer?: SceneRasterizerHostFactoryV1;
}

export function createNativeHost(options: CreateNativeHostOptions = {}): ClientHost {
  return {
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
    agentProcess: createAgentProcessHost(),
    // TODO: iOS must OMIT this — the OS reclaims a background socket, so a
    // listener there would die without saying so. One JavaScript frontend serves
    // both Apple platforms, so `.tauri` resolution cannot separate them and the
    // decision belongs here, behind the `host_platform` command. Wiring that
    // omission (and the web build's, which omits it by construction) is CRY-163.
    localBridge: createLocalBridgeHost(),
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
