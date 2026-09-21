import { convertFileSrc, invoke } from '@tauri-apps/api/core';
import { getCurrentWebview } from '@tauri-apps/api/webview';
import { onOpenUrl } from '@tauri-apps/plugin-deep-link';
import { open, save } from '@tauri-apps/plugin-dialog';
import { writeFile } from '@tauri-apps/plugin-fs';
import { openUrl } from '@tauri-apps/plugin-opener';
import type {
  ClientHost,
  LocalFileDragEvent,
  LocalFileReference,
  NavigationHost,
  SessionCarrier,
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
import { createProviderSignIn } from './providerSignIn';
import { createTauriRenderCoreHost } from './tauriRenderCoreHost';
import { createNativeTextMeasurementCore } from './render-core/textMeasurementCore';
import { applyNativePlatformClass } from './nativePlatformClass';
import { configureTauriViewport } from './tauriViewportLock';
import { createDetachedRenderCoreHostNative } from './detached-renderer/createDetachedRenderCoreHost.native';

function createWebviewNavigation(): NavigationHost {
  return {
    currentPath: () => window.location.pathname,
    currentQuery: () => window.location.search,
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

function localFileReference(path: string): LocalFileReference {
  return {
    path,
    name: localFileName(path),
    previewUrl: convertFileSrc(path),
  };
}

function viewportPosition(position: Readonly<{ x: number; y: number }>) {
  const scaleFactor = window.devicePixelRatio || 1;
  return {
    x: position.x / scaleFactor,
    y: position.y / scaleFactor,
  };
}

async function pickLocalFiles(): Promise<readonly LocalFileReference[]> {
  try {
    const selected = await open({
      multiple: true,
      directory: false,
    });
    if (selected === null) return [];
    const paths = Array.isArray(selected) ? selected : [selected];
    return paths.map(localFileReference);
  } catch (error) {
    console.error('Native file selection failed', error);
    return [];
  }
}

async function subscribeLocalFileDrag(
  listener: (event: LocalFileDragEvent) => void,
): Promise<() => void> {
  return getCurrentWebview().onDragDropEvent(({ payload }) => {
    if (payload.type === 'leave') {
      listener({ type: 'leave' });
      return;
    }

    const position = viewportPosition(payload.position);
    if (payload.type === 'drop') {
      listener({
        type: 'drop',
        position,
        files: payload.paths.map(localFileReference),
      });
      return;
    }

    listener({ type: payload.type, position });
  });
}

const CREDENTIALS_PLUGIN = 'plugin:crystal-credentials';

/**
 * Which carrier this shell's session rides on, decided by where the document was loaded from.
 *
 * The packaged app serves its document from `tauri://localhost`. The server hands that origin
 * no cookie — it is not an origin a browser could ever present — and answers it with a token
 * pair instead, so the session is a bearer token and its refresh token lives in the Keychain.
 *
 * `native:dev` loads the same document from the Vite dev server over `http://`, where the page is
 * an ordinary browser origin behind the dev proxy: cookies work there, the server classifies it
 * as a browser and would refuse it a token, so it stays on the cookie carrier.
 */
function createSessionCarrier(
  documentLocation: Pick<Location, 'protocol'>,
): SessionCarrier {
  if (documentLocation.protocol !== 'tauri:') return { kind: 'cookie' };
  return {
    kind: 'bearer',
    loadRefreshToken: () =>
      invoke<string | null>(`${CREDENTIALS_PLUGIN}|load_refresh_token`),
    saveRefreshToken: (token) =>
      invoke<void>(`${CREDENTIALS_PLUGIN}|save_refresh_token`, { token }),
    clearRefreshToken: () =>
      invoke<void>(`${CREDENTIALS_PLUGIN}|clear_refresh_token`),
    // The provider's pages run in the system browser, not in this webview, and come back through
    // the `crystal-auth://` scheme registered with the bundle.
    openProviderSignIn: createProviderSignIn({
      openUrl: (url) => openUrl(url),
      onOpenUrl,
    }),
  };
}

interface CreateNativeHostOptions {
  readonly detachedRenderer?: SceneRasterizerHostFactoryV1;
  /** Where the document was served from; the webview's own location unless a test says otherwise. */
  readonly documentLocation?: Pick<Location, 'protocol'>;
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
      pickLocalFiles,
      subscribeLocalFileDrag,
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
          // it; the load starts here and the mount awaits `host.whenReady()`.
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
    sessionCarrier: createSessionCarrier(
      options.documentLocation ?? window.location,
    ),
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
