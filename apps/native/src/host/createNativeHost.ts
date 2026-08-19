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
import type { HostPlatform } from './hostPlatform';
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
  /**
   * The OS this shell was built for, as the Rust `host_platform` command
   * reports it.
   *
   * Required rather than defaulted: one JavaScript frontend serves both Apple
   * platforms, so `.tauri` file resolution cannot tell them apart and a default
   * would be this file quietly deciding for a platform nobody considered.
   */
  readonly platform: HostPlatform;
  readonly detachedRenderer?: SceneRasterizerHostFactoryV1;
}

/**
 * Can this shell keep a loopback listener alive?
 *
 * TODO: only macOS today. iOS is the reason this is a runtime question at all —
 * it shares this exact JavaScript frontend with macOS, and the OS reclaims a
 * background socket, so a listener there would die without saying so and the
 * designer would watch a spinner that never resolves.
 *
 * TODO: a future Linux or Windows desktop build reports `'other'` and is
 * excluded here. That is deliberate while none exists — a capability is claimed
 * for platforms somebody has checked, never for platforms nobody has — and
 * adding one is a word in this function.
 */
function canListenLocally(platform: HostPlatform): boolean {
  return platform === 'macos';
}

export function createNativeHost(options: CreateNativeHostOptions): ClientHost {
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
    // PRESENT ONLY where the shell can keep a loopback listener alive — see
    // `canListenLocally`. Omitting it is what makes calling the sync entry point
    // from a build that cannot listen a compile error rather than a runtime one:
    // the property is optional on `ClientHost`, so a caller has to check.
    ...(canListenLocally(options.platform) ? { localBridge: createLocalBridgeHost() } : {}),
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
