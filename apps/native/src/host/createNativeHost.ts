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
import {
  CanvasTraceRecorder,
  CausalContextStore,
  decodeTraceProducerId,
} from '@repo/renderer/render-core/trace';
import { createNativeProfileRecordingHost } from './profileRecording';
import { createTauriRenderCoreHost } from './tauriRenderCoreHost';
import { createNativeTextMeasurementCore } from './render-core/textMeasurementCore';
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
  const trace = import.meta.env.DEV
    ? {
        recorder: new CanvasTraceRecorder({
          producerId: decodeTraceProducerId(1),
          nowMonotonicMs: () => performance.now(),
          encodeRecord: (record) =>
            new TextEncoder().encode(JSON.stringify(record)),
        }),
        causalContexts: new CausalContextStore(),
      }
    : null;
  const profileRecording = trace
    ? createNativeProfileRecordingHost(
        (command, args) =>
          invoke(command, args as Parameters<typeof invoke>[1]),
        trace,
      )
    : undefined;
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
          // Native drives TWO render-cores: Metal paints through `invoke` above,
          // and this in-webview wasm instance measures text synchronously —
          // which the IPC transport cannot do, and which Scene Geometry requires
          // in the frame an edit lands. Created per host so it is torn down with
          // it; the load starts here and the mount awaits `host.whenReady`.
          textMeasurement: createNativeTextMeasurementCore(),
          ...(trace === null
            ? {}
            : {
                traceRecorder: trace.recorder,
                causalContexts: trace.causalContexts,
              }),
        }),
    },
    detachedRenderer:
      options.detachedRenderer ?? createDetachedRenderCoreHostNative(),
    toolbarGlass: createToolbarGlassHost(),
    ...(profileRecording === undefined ? {} : { profileRecording }),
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
