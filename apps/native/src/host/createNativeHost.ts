import { fetchWindowsAuth } from './windowsAuth';
import { fetchWindowsProduct } from './windowsHttp';
import { openWindowsRealtimeSocket } from './windowsRealtime';
import { createNativeDiagnosticsHost } from './nativeDiagnosticsHost';
import {
  type AttachmentPicker,
  createNativeFileHost,
  readNativeClipboardFiles,
  readNativeDroppedFiles,
} from './nativeFileHost';
import { createLocalCloseProtection } from './localCloseBarrier';
import { createNativeLocalLibrary } from './local-library/nativeLocalLibrary';
import { publicApplicationOrigin } from './publicApplicationOrigin';
import { Channel } from '@tauri-apps/api/core';
import { invoke } from './invokeCommand';
import { listen } from '@tauri-apps/api/event';
import { getCurrentWebview } from '@tauri-apps/api/webview';
import { onOpenUrl } from '@tauri-apps/plugin-deep-link';
import { openUrl } from '@tauri-apps/plugin-opener';
import type {
  ClientHost,
  LocalFileDragEvent,
  NativeInvokeTimingSample,
  NativeQueueAdmission,
  NavigationHost,
  SessionCarrier,
} from '@repo/product/platform';
import { createAppUpdatesHost } from './appUpdates';
import type { SceneRasterizerHostFactoryV1 } from '@repo/renderer';
import { CANVAS_PROFILER_BUILD } from '@repo/renderer/render-core/latency';
import type { RGBA } from '@repo/paint';
import {
  CanvasTraceRecorder,
  CausalContextStore,
  decodeTraceProducerId,
} from '@repo/renderer/render-core/trace';
import { createNativeProfileRecordingHost } from './profileRecording';
import {
  createProviderSignIn,
  type ProviderSignInPorts,
} from './providerSignIn';
import { createNativeLocalAiHost } from './localAiHost';
import { createNativeLocalAgentHost } from './localAgent';
import { createNativeBrowserHost } from './browserHost';
import { createExternalBrowserHost } from './externalBrowserHost';
import {
  createNativeColorSampler,
  createWebViewColorSampler,
} from './colorSampler';
import { createNativeBackgroundWork } from './backgroundWork';
import { createTauriRenderCoreHost } from './tauriRenderCoreHost';
import {
  createNativeTextMeasurementCore,
  getCompiledMeasurementModule,
} from './render-core/textMeasurementCore';
import { applyNativePlatformClass } from './nativePlatformClass';
import { configureTauriViewport } from './tauriViewportLock';
import { createDetachedRenderCoreHostNative } from './detached-renderer/createDetachedRenderCoreHost.native';
import type { GeometryWorkerClient } from './agent-geometry/geometryWorkerClient';
import type { TextLayoutMetricsProvider } from '@repo/renderer/text-metrics';

function createWebviewNavigation(): NavigationHost {
  return {
    currentPath: () => window.location.pathname,
    currentQuery: () => window.location.search,
    currentHash: () => window.location.hash,
    replace: (path) => window.history.replaceState(null, '', path),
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

/** An OS delivery is external to RouterProvider.navigate and must notify its subscribers. */
export function replaceNativeNavigation(
  navigation: NavigationHost,
  path: string,
): void {
  navigation.replace(path);
  window.dispatchEvent(new PopStateEvent('popstate'));
}

async function subscribeLocalFileDrag(
  platform: string | undefined,
  listener: (event: LocalFileDragEvent) => void,
): Promise<() => void> {
  let active = true;
  const unsubscribe = await getCurrentWebview().onDragDropEvent(
    ({ payload }) => {
      if (payload.type === 'leave') {
        listener({ type: 'leave' });
        return;
      }

      // Wry passes Win32 client pixels from ScreenToClient, AppKit points and
      // GTK widget coordinates. Hit testing in the editor always uses CSS pixels.
      const { x, y } = payload.position;
      const scale = platform === 'windows' ? window.devicePixelRatio || 1 : 1;
      const position = { x: x / scale, y: y / scale };
      if (payload.type === 'drop') {
        listener({
          type: 'drop',
          position,
          pickFiles: () =>
            active
              ? readNativeDroppedFiles(payload.paths).catch(() => [])
              : Promise.resolve([]),
        });
        return;
      }

      listener({ type: payload.type, position });
    },
  );
  return () => {
    active = false;
    unsubscribe();
  };
}

const CREDENTIALS_PLUGIN = 'plugin:crystal-credentials';

type DocumentLocation = Pick<Location, 'protocol'> &
  Partial<Pick<Location, 'origin'>>;

/** Only the local, packaged shell uses native credentials. Bare Vite previews keep cookies. */
function createSessionCarrier(
  documentLocation: DocumentLocation,
  platform?: string,
  providerPorts?: ProviderSignInPorts,
): SessionCarrier {
  const windowsPackage =
    platform === 'windows' &&
    (documentLocation.origin === 'http://tauri.localhost' ||
      documentLocation.origin === 'https://tauri.localhost');
  if (documentLocation.protocol !== 'tauri:' && !windowsPackage)
    return { kind: 'cookie' };
  return {
    kind: 'bearer',
    ...(windowsPackage
      ? {
          fetchAuth: fetchWindowsAuth,
          fetchProduct: fetchWindowsProduct,
          openRealtimeSocket: openWindowsRealtimeSocket,
        }
      : {}),
    loadRefreshToken: () =>
      invoke<string | null>(`${CREDENTIALS_PLUGIN}|load_refresh_token`),
    saveRefreshToken: (token) =>
      invoke<void>(`${CREDENTIALS_PLUGIN}|save_refresh_token`, { token }),
    compareExchangeRefreshToken: (expected, replacement) =>
      invoke<boolean>(`${CREDENTIALS_PLUGIN}|compare_exchange_refresh_token`, {
        expected,
        replacement,
      }),
    clearRefreshToken: () =>
      invoke<void>(`${CREDENTIALS_PLUGIN}|clear_refresh_token`),
    // The provider's pages run in the system browser, not in this webview, and come back through
    // the `crystal-auth://` scheme registered with the bundle.
    openProviderSignIn: createProviderSignIn(
      providerPorts ?? {
        openUrl: (url) => openUrl(url),
        onOpenUrl,
      },
    ),
  };
}

interface CreateNativeHostOptions {
  /** OS reported by Rust at startup. */
  readonly platform?: string;
  /** Selected from the authoritative Rust host_platform value at startup. */
  readonly enableBrowser?: boolean;
  readonly enableLocalLibrary?: boolean;
  readonly enableLocalAi?: boolean;
  readonly attachmentPicker?: AttachmentPicker;
  readonly enableFileClipboard?: boolean;
  /** The shell can read the clipboard's HTML, which its WebView sanitizes on paste. */
  readonly enableHtmlClipboard?: boolean;
  readonly providerSignInPorts?: ProviderSignInPorts;
  readonly mcp?: ClientHost['mcp'];
  readonly enableColorSampling?: boolean;
  /** The shell can run a page the user cannot see at full speed (`background_work`). */
  readonly enableBackgroundWork?: boolean;
  /** Keep the document previews' parsers in the per-user store (`preview_runtimes`). */
  readonly enablePreviewRuntimes?: boolean;
  readonly enableNativeDiagnostics?: boolean;
  readonly enableCameraPresentation?: boolean;
  /** The shell installs its own updates (a packaged macOS release). */
  readonly enableAppUpdates?: boolean;
  readonly detachedRenderer?: SceneRasterizerHostFactoryV1;
  /** Where the document was served from; the webview's own location unless a test says otherwise. */
  readonly documentLocation?: DocumentLocation;
}

export function createNativeHost(
  options: CreateNativeHostOptions = {},
): ClientHost {
  const isMac = options.platform === 'macos' || options.platform === undefined;
  const colorSampler = options.enableColorSampling
    ? !isMac
      ? createWebViewColorSampler()
      : createNativeColorSampler(() =>
          invoke<RGBA | null>('sample_screen_color'),
        )
    : undefined;
  let geometryWorker: Promise<GeometryWorkerClient> | undefined;
  const loadGeometryWorker = () =>
    (geometryWorker ??= import('./agent-geometry/nativeAgentGeometry')
      .then(({ createNativeAgentGeometry }) => createNativeAgentGeometry())
      .catch((error) => {
        geometryWorker = undefined;
        throw error;
      }));
  const nativeInvokeTimingListeners = new Set<
    (sample: NativeInvokeTimingSample) => void
  >();
  const queueAdmissionListeners = new Set<
    (sample: NativeQueueAdmission) => void
  >();
  const { registerLocalCloseBarrier, onWrite } = createLocalCloseProtection();
  let nativeTimingToken: symbol | null = null;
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
    ...(options.enableAppUpdates ? { appUpdates: createAppUpdatesHost() } : {}),
    ...(options.enableNativeDiagnostics
      ? {
          nativeDiagnostics: createNativeDiagnosticsHost((command, args) =>
            invoke(command, args),
          ),
        }
      : {}),
    ...(options.enableLocalLibrary
      ? {
          registerCloseBarrier: (handlers) =>
            registerLocalCloseBarrier(
              {
                invoke: (command, args) => invoke(command, args),
                listen: async (listener) =>
                  (await import('../earlyClose')).takeCloseListener(listener),
              },
              handlers,
            ),
        }
      : {}),
    ...(options.mcp ? { mcp: options.mcp } : {}),
    ...(options.enableBrowser
      ? {
          browser: createNativeBrowserHost(
            (command, args) => invoke(command, args),
            (url) => openUrl(url),
            {
              // Only macOS has the guest browser both of these run in.
              enableCapture: options.platform === 'macos',
              ...(options.platform === 'macos'
                ? {
                    channel: (receive: (event: unknown) => void) =>
                      new Channel<unknown>(receive),
                  }
                : {}),
              externalBrowsers: createExternalBrowserHost((command, args) =>
                invoke(command, args),
              ),
            },
          ),
        }
      : {}),
    navigation: createWebviewNavigation(),
    publicApplicationOrigin: () =>
      publicApplicationOrigin(import.meta.env.VITE_PUBLIC_APP_URL),
    files: {
      ...createNativeFileHost(options.attachmentPicker),
      ...(options.enableFileClipboard && {
        readClipboardFiles: readNativeClipboardFiles,
      }),
      ...(options.enableHtmlClipboard && {
        readClipboardHtml: () => invoke<string | null>('read_clipboard_html'),
      }),
      exposesLocalFileReferences: true,
      subscribeLocalFileDrag: (listener) =>
        subscribeLocalFileDrag(options.platform, listener),
    },
    renderer: {
      kind: 'native',
      async prepareTextMeasurement() {
        await getCompiledMeasurementModule();
      },
      setCanvasCursor: (cursor) => {
        if (!document.documentElement.classList.contains('native-macos'))
          return;
        const custom =
          /^image-set\(url\("data:image\/svg\+xml,([^"]+)"\) 2x\) (\d+) (\d+), ([\w-]+)$/.exec(
            cursor,
          );
        if (cursor.startsWith('image-set(') && !custom) return;
        // AppKit's keyword fallback is an arrow. Use an empty image for CSS
        // `none`, so stationary refresh stays invisible without globally hiding
        // the pointer after it leaves the canvas.
        const svg =
          cursor === 'none'
            ? '<svg xmlns="http://www.w3.org/2000/svg" width="2" height="2"></svg>'
            : custom
              ? decodeURIComponent(custom[1]!)
              : null;
        void invoke('set_canvas_cursor', {
          svg,
          hotspotX: custom ? Number(custom[2]) : 0,
          hotspotY: custom ? Number(custom[3]) : 0,
          keyword: custom ? custom[4] : cursor,
        }).catch((error: unknown) => {
          console.error('[native cursor] Could not update pointer', error);
        });
      },
      restoreCursorAfterShortcut: () => {
        if (!document.documentElement.classList.contains('native-macos'))
          return;
        void invoke('restore_canvas_cursor').catch((error: unknown) => {
          console.error('[native cursor] Could not restore pointer', error);
        });
      },
      createHost: ({
        onReady,
        onHostDead,
        outputId: viewId = 'main-canvas',
      }) => {
        const outputId =
          viewId === 'main-canvas' ? 'main-canvas' : crypto.randomUUID();
        const preparation =
          outputId === 'main-canvas'
            ? options.platform === 'macos'
              ? invoke<void>('await_main_canvas')
              : Promise.resolve()
            : invoke('create_canvas_output', { id: outputId });
        // A new host can upload its scene before activating its layer.
        // Couple retirement to the owning bulk, even across a reload.
        const sceneLease =
          outputId === 'main-canvas'
            ? crypto.randomUUID().replaceAll('-', '')
            : null;
        let retiring = false;
        const host = createTauriRenderCoreHost({
          outputId,
          enableCameraPresentation: options.enableCameraPresentation === true,
          recordAgentFonts:
            options.enableLocalAi === true && viewId === 'main-canvas',
          invoke: (command, args, headers) => {
            const send = () =>
              invoke(command, args as Parameters<typeof invoke>[1], {
                headers: {
                  ...headers,
                  'x-crystal-output': outputId,
                  ...(sceneLease &&
                  (command === 'frame_commit' ||
                    (retiring && command === 'set_canvas_active'))
                    ? { 'x-crystal-scene-lease': sceneLease }
                    : {}),
                },
              });
            return outputId === 'main-canvas' && options.platform !== 'macos'
              ? send()
              : preparation.then(send);
          },
          onReady,
          onHostDead,
          // Native drives TWO render-cores: Metal paints through `invoke` above,
          // and this in-webview wasm instance measures text synchronously,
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
          ...(CANVAS_PROFILER_BUILD
            ? {
                nativeTimingToken: () => nativeTimingToken,
                onNativeQueueAdmission: (sample) => {
                  if (
                    outputId === 'main-canvas' &&
                    queueAdmissionListeners.size
                  )
                    for (const listener of queueAdmissionListeners)
                      listener(sample);
                },
                onNativeInvokeTiming: (sample) => {
                  for (const listener of nativeInvokeTimingListeners) {
                    listener({ ...sample, outputId });
                  }
                },
              }
            : {}),
        });
        const awaitMeasurement = host.whenReady;
        host.whenReady = async () => {
          await preparation;
          await awaitMeasurement?.();
        };
        const teardown = host.teardown;
        host.teardown = () => {
          retiring = true;
          teardown();
          if (outputId !== 'main-canvas')
            void preparation
              .then(() => invoke('close_canvas_output', { id: outputId }))
              .catch((error) =>
                console.error('[native output] close failed', error),
              );
        };
        return host;
      },
    },
    detachedRenderer:
      options.detachedRenderer ?? createDetachedRenderCoreHostNative(),
    ...(options.enableLocalLibrary
      ? {
          ...(() => {
            const localLibrary = createNativeLocalLibrary({
              onWrite,
              invoke: (command, input) => invoke(command, input),
            });
            return {
              localLibrary,
              localLibraryIdentity: localLibrary.identity,
            };
          })(),
        }
      : {}),
    sessionCarrier: createSessionCarrier(
      options.documentLocation ?? window.location,
      options.platform,
      options.providerSignInPorts,
    ),
    ...(options.enablePreviewRuntimes
      ? {
          previewRuntimes: {
            load: (runtime) =>
              invoke<ArrayBuffer>('preview_runtime_load', { runtime }),
          },
        }
      : {}),
    ...(colorSampler && { colorSampler }),
    cancelCanvasCleanup() {
      // Best effort, never await the render thread on the path into a file.
      void invoke('cancel_canvas_cleanup').catch(() => {});
    },
    ...(options.enableBackgroundWork
      ? {
          holdBackgroundWork: createNativeBackgroundWork((command, args) =>
            invoke(command, args),
          ),
        }
      : {}),
    ...(options.enableLocalAi
      ? {
          async renderDetached(
            ...args: Parameters<NonNullable<ClientHost['renderDetached']>>
          ) {
            const { nativeDetachedRender } =
              await import('./detached-render-worker/nativeDetachedRender');
            return nativeDetachedRender.run(...args);
          },
          retainDetachedRender() {
            let release: (() => void) | undefined;
            let released = false;
            import('./detached-render-worker/nativeDetachedRender').then(
              ({ nativeDetachedRender }) => {
                if (!released) release = nativeDetachedRender.retain();
              },
              () => {},
            );
            return () => {
              released = true;
              release?.();
            };
          },
          async measureAgentGeometry(
            ...args: Parameters<NonNullable<ClientHost['measureAgentGeometry']>>
          ) {
            return (await loadGeometryWorker())(...args);
          },
          retainAgentGeometry(provider: TextLayoutMetricsProvider | null) {
            let release: (() => void) | undefined;
            let released = false;
            loadGeometryWorker().then(
              (client) => {
                if (!released) release = client.retain(provider);
              },
              () => {},
            );
            return () => {
              released = true;
              release?.();
            };
          },
          localAi: createNativeLocalAiHost(
            (command, args) => invoke(command, args),
            (onmessage) => new Channel<unknown>(onmessage),
            (url) => openUrl(url),
            isMac
              ? (listener) => listen('crystal://provider-tools-ready', listener)
              : undefined,
            isMac
              ? (listener) =>
                  listen<unknown>('crystal://local-ai-setup-issues', (event) =>
                    listener(event.payload),
                  )
              : undefined,
            { videoPosters: isMac },
          ),
          localAgent: createNativeLocalAgentHost(
            (command, args, options) => invoke(command, args, options),
            (onmessage) => new Channel<unknown>(onmessage),
          ),
        }
      : {}),
    ...(profileRecording === undefined ? {} : { profileRecording }),
    ...(!CANVAS_PROFILER_BUILD
      ? {}
      : {
          performanceDiagnostics: {
            ...(options.enableNativeDiagnostics &&
            import.meta.env.VITE_E2E === 'true'
              ? {
                  sampleDisplayClock: () =>
                    invoke<number>('sample_display_clock'),
                }
              : {}),
            subscribeNativeQueueAdmission(listener) {
              queueAdmissionListeners.add(listener);
              return () => queueAdmissionListeners.delete(listener);
            },
            subscribeNativeInvokeTiming(
              listener: (sample: NativeInvokeTimingSample) => void,
            ) {
              nativeTimingToken ??= Symbol('native-queue-observer');
              nativeInvokeTimingListeners.add(listener);
              return () => {
                nativeInvokeTimingListeners.delete(listener);
                if (!nativeInvokeTimingListeners.size) nativeTimingToken = null;
              };
            },
          },
        }),
    configureViewport(document) {
      const restoreViewport = configureTauriViewport(document);
      const removePlatformClass = applyNativePlatformClass(
        document,
        options.platform,
      );
      return () => {
        removePlatformClass();
        restoreViewport();
      };
    },
  };
}
