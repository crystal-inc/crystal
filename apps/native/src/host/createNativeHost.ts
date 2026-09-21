import { convertFileSrc, invoke } from '@tauri-apps/api/core';
import { getCurrentWebview } from '@tauri-apps/api/webview';
import { open, save } from '@tauri-apps/plugin-dialog';
import { readFile, writeFile } from '@tauri-apps/plugin-fs';
import type {
  ClientHost,
  LocalFileDragEvent,
  LocalFileReference,
  NavigationHost,
  PickedFile,
  PickFilesRequest,
  PickFilesResult,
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
import { decodeNativeBytes } from './render-core/nativeFrameCodec';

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
      await invoke('set_toolbar_glass_rects', {
        rects: [],
        viewportH: viewportHeight,
      });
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

function nativePickedFile(path: string): PickedFile {
  const name = localFileName(path);
  let loaded: Promise<File> | undefined;
  return {
    name,
    localReference: localFileReference(path),
    toFile() {
      loaded ??= readFile(path).then((bytes) => new File([bytes], name));
      return loaded;
    },
  };
}

async function devFilePickerOverride(): Promise<PickedFile | null> {
  if (!import.meta.env.DEV) return null;
  const path = await invoke<string | null>('dev_file_picker_override_path');
  if (!path) return null;

  const name = localFileName(path);
  let loaded: Promise<File> | undefined;
  return {
    name,
    localReference: localFileReference(path),
    toFile() {
      loaded ??= invoke<unknown>('dev_read_file_picker_override').then(
        (result) => {
          const bytes = decodeNativeBytes(result);
          if (!bytes) {
            throw new Error('Native development file reply was not binary');
          }
          return new File([bytes.slice().buffer], name);
        },
      );
      return loaded;
    },
  };
}

async function pickFiles(request: PickFilesRequest): Promise<PickFilesResult> {
  try {
    const override = await devFilePickerOverride();
    if (override) return { status: 'selected', files: [override] };

    const selected = await open({
      multiple: request.selection === 'multiple',
      directory: false,
      ...(request.filters?.length
        ? {
            filters: request.filters.map((filter) => ({
              name: filter.label,
              extensions: [...filter.extensions],
            })),
          }
        : {}),
    });
    if (selected === null) return { status: 'cancelled' };

    const paths = Array.isArray(selected) ? selected : [selected];
    const [first, ...rest] = paths;
    if (!first) return { status: 'cancelled' };
    return {
      status: 'selected',
      files: [nativePickedFile(first), ...rest.map(nativePickedFile)],
    };
  } catch (error) {
    console.error('Native file selection failed', error);
    return { status: 'failed', code: 'system', retryable: true };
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

interface CreateNativeHostOptions {
  readonly detachedRenderer?: SceneRasterizerHostFactoryV1;
}

export function createNativeHost(
  options: CreateNativeHostOptions = {},
): ClientHost {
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
      pickFiles,
      exposesLocalFileReferences: true,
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
