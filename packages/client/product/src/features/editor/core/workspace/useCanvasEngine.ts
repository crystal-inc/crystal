import { useCodeModeOwner } from '../code-mode/CodeModeContext';
import { codeModeCanvasVisibility } from '../code-mode/codeModeCanvas';
import { devTrace } from '@repo/shared';
import { createSharedResourceBudget } from '@repo/renderer';
import { wireCanvasResourceBudget } from '../engine/hosts/wireCanvasResourceBudget';
/**
 * Initializes the live canvas engine inside the given container ref and wires:
 *  - canvas viewport-size tracking (ResizeObserver → useCanvasViewportSizeStore)
 *  - font-ready re-renders (CSS `loadingdone` + font registration)
 *
 * ONE render-core backend selected by the installed client host: the WASM-backed
 * `RenderCoreCanvasEngine` in a browser, the native (Tauri Metal) host over an IPC
 * host inside Tauri. Both receive the SAME production `stateProvider` /
 * `presenceProvider`, so committing gestures mutate the real document.
 *
 * There is no fallback ladder. If render-core fails
 * to load/init, loses a WebGL context it can't restore, or (native) latches its
 * IPC host dead mid-session, the hook writes a VISIBLE typed fatal status
 * (`rendererStatus`) — `RendererFatalOverlay` renders it. The document is never
 * touched (render-core is read-only over the scene), so a failure is a rendering
 * outage the user can recover from by reloading, not data loss. Legitimate
 * render-core SELF-recovery (WebGL context-restore reapply) still runs — that is
 * render-core resilience, not a fallback.
 *
 * Returns nothing — the engine takes over the DOM container on mount and
 * cleans up (engine, GL canvas, WASM, observer, subscriptions) on unmount.
 *
 * Mount ONCE at the editor's canvas root.
 */

import type { RefObject } from 'react';
import { CANVAS_PROFILER_BUILD } from '@repo/renderer/render-core/latency';
import { useMountEffect } from '@repo/shared/react';
import { useEditorSpace } from './EditorSpaceContext';
import {
  ClipboardHandler,
  installCanvasDensityWatcher,
  type RenderCoreCanvasEngine,
} from '@repo/renderer';
import { createRenderCoreEngine } from '@/features/editor/core/engine/setupEngine';
import { createStateProvider } from '@/features/editor/core/engine/stateProvider';
import { runWhenCanvasStylesReady } from '../engine/canvasStyles';
import { getCurrentPresence } from '@/features/editor/core/engine/presenceProvider';
import {
  getCurrentLocalScene,
  publishCurrentLocalScene,
  subscribeCurrentLocalScene,
} from '@/features/editor/core/engine/currentLocalScene';
import {
  publishOwnedCanvasEngine,
  getCurrentCanvasEngine,
  type CanvasEngineResetPort,
} from '@/features/editor/core/engine/currentCanvasEngine';
import { publishEditorExportChannel } from '@/features/editor/core/engine/editorExportCapability';
import { observeOpeningPlacement } from '@/features/editor/core/workspace/observeOpeningPlacement';
import { wireCanvasActive } from '@/features/editor/core/engine/hosts/wireCanvasActive';
import {
  loadRenderCore,
  type LoadedRenderCore,
} from '@/features/editor/core/render-core/loadRenderCore';
import { setDevSamplePixel } from '@/features/editor/core/workspace/devDebug';
import { attachCanvasAccessibility } from '@/features/editor/core/accessibility';
import {
  publishFrameMetrics,
  registerProfilerCanvasViewport,
  setProfilerBackend,
  registerDebugTilesHandler,
  registerFrameMetricsHandler,
  registerPhantomCheckHandler,
} from '@/features/editor/devtools/tabs/performance/frameMetricsBus';
import { profilerFrameFromSample } from '@/features/editor/devtools/tabs/performance/profilerReducers';
import type { WakeSource } from '@repo/renderer/render-core/RenderCoreCanvasEngine';
import { getClientHost, type NativeRenderCoreHost } from '@/platform';
import { mainCanvasViewState } from '../engine/canvasStateBinding';
import { createCanvasGeometryPublisher } from './canvasGeometry';
import { isMainCanvasSession, type CanvasSession } from './canvasSession';
import { createCanvasEyedropperPort } from '@/features/editor/core/eyedropper/createCanvasEyedropperPort';
import { isInputOwnedEvent } from '@repo/shared';
import { recordSceneMirror } from '@repo/renderer/render-core/mirror';
import type { RenderCoreHost } from '@repo/renderer/render-core/RenderCoreHost';
import { getCurrentDoc } from '@/features/editor/core/engine/currentDoc';
import { getSceneMirrorStore } from '@/features/editor/core/render-mirror/sceneMirrorStore';
import { persistSceneMirror } from '@/features/editor/core/render-mirror/persistSceneMirror';
import {
  markOpening,
  type OpeningMilestone,
} from '@/features/editor/core/opening/openingProgress';
import { SCENE_MIRROR_MAX_BYTES } from '@/features/editor/core/render-mirror/sceneMirrorLimits';
import { getWorkspaceDocumentRef } from '@/features/workspace-runtime/workspaceDocumentReferences';
import { workspaceViewIdentity } from './workspaceViewIdentity';
import { useCanvasPreferencesStore } from '@/features/editor/core/stores/canvasPreferences';

/**
 * The minimal engine surface the ancillary wiring depends on.
 */
interface LiveEngine {
  readonly sceneReveal: RenderCoreCanvasEngine['sceneReveal'];
  readonly pointing?: RenderCoreCanvasEngine['pointing'];
  readonly landings?: RenderCoreCanvasEngine['landings'];
  readonly canvasAnimations?: RenderCoreCanvasEngine['canvasAnimations'];
  waitForImageAsset?: RenderCoreCanvasEngine['waitForImageAsset'];
  getLoadedImageBytes?: RenderCoreCanvasEngine['getLoadedImageBytes'];
  readonly containerLabels?: RenderCoreCanvasEngine['containerLabels'];
  hideComponentSetOutlines?: RenderCoreCanvasEngine['hideComponentSetOutlines'];
  readonly interactions?: RenderCoreCanvasEngine['interactions'];
  getTextLayoutSource(): ReturnType<
    RenderCoreCanvasEngine['getTextLayoutSource']
  >;
  getTextLayoutMetricsProvider(): ReturnType<
    RenderCoreCanvasEngine['getTextLayoutMetricsProvider']
  >;
  readonly autoLayoutPreview: RenderCoreCanvasEngine['autoLayoutPreview'];
  markDirty(source?: WakeSource): void;
  setProgramAnimation?: RenderCoreCanvasEngine['setProgramAnimation'];
  invalidateLocalSceneChange: RenderCoreCanvasEngine['invalidateLocalSceneChange'];
  getLocalScene(): ReturnType<RenderCoreCanvasEngine['getLocalScene']>;
  getExportChannel(): ReturnType<RenderCoreCanvasEngine['getExportChannel']>;
  beginReset(): Promise<void>;
  endReset(): void;
  settleToFullApplied(): Promise<boolean>;
  awaitPresentedScene(signal: AbortSignal): Promise<boolean>;
  subscribePresentationInvalidation(listener: () => void): () => void;
  subscribeFirstFrame(listener: () => void): () => void;
  destroy(): void;
}

let nextCanvasEngineId = 1;

export function useCanvasEngine(
  containerRef: RefObject<HTMLDivElement | null>,
  workspaceSignal: AbortSignal,
  session?: CanvasSession,
): void {
  const editorSpace = useEditorSpace();
  const codeMode = useCodeModeOwner();
  const layoutOwner = editorSpace?.layoutOwner;
  useMountEffect(() => {
    const signal = session?.signal ?? workspaceSignal;
    const state = session?.binding.state ?? mainCanvasViewState;
    const main = session?.main ?? true;
    const container = containerRef.current;
    if (!container || signal.aborted) return;
    // An opening clips input/overlays independently of the renderer's surface.
    // Main stays full-window beneath Tokens and the resource-independent split.
    const opening = container.closest<HTMLElement>('[data-canvas-opening]');
    const panel = () =>
      opening?.closest<HTMLElement>('[data-panel-space-pane]') ?? null;
    const codeGroup = () =>
      opening?.closest<HTMLElement>('[data-code-canvas-group]')?.dataset
        .codeCanvasGroup;
    const canvasCover = (
      container.closest<HTMLElement>('[data-native-canvas-cover]') ?? container
    ).style;
    const renderer = getClientHost().renderer;
    const resourceBudgets =
      editorSpace?.resourceBudgets ?? createSharedResourceBudget();
    const standardVisibility = layoutOwner
      ? codeModeCanvasVisibility(
          layoutOwner,
          session?.descriptor.paneId ?? 'main',
          codeMode,
        )
      : undefined;
    const budgetVisibility =
      layoutOwner && standardVisibility
        ? {
            isVisible: () => {
              if (codeGroup() === 'tucked') return false;
              const paneId = panel()?.dataset.panelSpacePane;
              if (!paneId) return standardVisibility.isVisible();
              const maximized = layoutOwner.getSnapshot().maximizedPaneId;
              return maximized === null || maximized === paneId;
            },
            subscribe: (publish: () => void) => {
              const stopVisibility = standardVisibility.subscribe(publish);
              const stopPlacement = opening
                ? observeOpeningPlacement(opening, publish)
                : undefined;
              return () => {
                stopVisibility();
                stopPlacement?.();
              };
            },
          }
        : undefined;
    let releaseResourceBudget: (() => void) | null = null;
    const attachResourceBudget = (
      host: LoadedRenderCore | NativeRenderCoreHost,
    ) => {
      releaseResourceBudget?.();
      releaseResourceBudget = wireCanvasResourceBudget(
        host,
        resourceBudgets,
        container,
        host === nativeHost
          ? (nativeHost?.outputId ??
              session?.descriptor.viewId ??
              'main-canvas')
          : (session?.descriptor.viewId ?? 'main-canvas'),
        budgetVisibility,
        () => engine?.markDirty(),
      );
    };

    let cancelled = false;
    let releaseStyleReadiness: (() => void) | null = null;

    // Reset any prior fatal state (StrictMode remount / navigation) before we
    // attempt to bring the backend up.
    state.rendererStatus.getState().setRendererStatus({ kind: 'pending' });

    /** Surface a VISIBLE typed fatal state — there is no fallback backend. */
    function fatal(reason: string, err?: unknown): void {
      if (cancelled) return;
      if (!canPublish()) {
        teardownCurrentEngine();
        return;
      }
      console.error(
        `[useCanvasEngine] render-core unavailable: ${reason}`,
        err,
      );
      teardownCurrentEngine();
      // Development builds carry the cause too, so the failure screen names it.
      const detail =
        import.meta.env.DEV && err !== undefined
          ? `: ${err instanceof Error ? err.message : String(err)}`
          : '';
      state.rendererStatus
        .getState()
        .setRendererStatus({ kind: 'fatal', reason: `${reason}${detail}` });
    }

    // Production state/presence — the SAME instances the backend receives, so
    // committing gestures (drag/resize/create/…) route through `doc.atomic`.
    const provider = session?.state ?? createStateProvider();
    const presence = session?.presence ?? getCurrentPresence();
    const ownsMain = () =>
      main &&
      (!session ||
        (session.binding.isCurrent() && isMainCanvasSession(session)));
    const canPublish = () =>
      !cancelled &&
      (!session || session.binding.isCurrent()) &&
      (!main || ownsMain());
    // Accessibility is a product service beside the renderer. It observes the
    // same production provider and survives renderer failures until the canvas
    // root itself unmounts.
    let detachAccessibility = (): void => {};

    const publishGeometry = createCanvasGeometryPublisher(state, !main);
    let previousPanel = panel();
    let previousCodePresentation = false;
    let previousCenter: { x: number; y: number } | undefined;
    const publishOrigin = (): void => {
      if (!container.isConnected || codeGroup() === 'tucked') return;
      const nextPanel = panel();
      const grouped = codeGroup() === 'code';
      const presentation =
        main && !nextPanel && codeMode?.getMode() === 'code'
          ? codeMode.getCanvasViewportRect()
          : null;
      const codePresentation = grouped || presentation !== null;
      const box = presentation ?? container.getBoundingClientRect();
      // Compositing may scale the native output or DOM canvas, while the
      // renderer continues to use its untransformed local coordinate system.
      const rect = codePresentation
        ? {
            x: box.x,
            y: box.y,
            width: container.clientWidth,
            height: container.clientHeight,
          }
        : box;
      if (main && !codePresentation) {
        const visible = (opening ?? container).getBoundingClientRect();
        const center = {
          x: visible.x - rect.x + visible.width / 2,
          y: visible.y - rect.y + visible.height / 2,
        };
        if (previousCenter && previousPanel !== nextPanel)
          state.viewport
            .getState()
            .rebaseOrigin(
              center.x - previousCenter.x,
              center.y - previousCenter.y,
            );
        previousCenter = center;
      }
      if (main && nextPanel) {
        const bounds = { x: 0, y: 0, width: rect.width, height: rect.height };
        state.viewportSize.getState().setVisible(bounds, bounds);
      }
      publishGeometry(
        rect,
        !main &&
          previousPanel === nextPanel &&
          !codePresentation &&
          !previousCodePresentation,
      );
      previousPanel = nextPanel;
      previousCodePresentation = codePresentation;
    };
    const resizeObserver = new ResizeObserver(([entry]) => {
      if (!entry || !canPublish()) return;
      publishOrigin();
    });

    // The mounted engine + its post-init ancillary teardown.
    let engine: LiveEngine | null = null;
    let resetPort: CanvasEngineResetPort | null = null;
    let resetPublicationRelease: (() => void) | null = null;
    let sessionRendererRelease: (() => void) | null = null;
    let exportCapabilityRelease: (() => void) | null = null;
    let ancillaryTeardown: (() => void) | null = null;
    // Render-core's loaded handle (GL context + WASM) — torn down on unmount /
    // fatal. Null on the native path.
    let renderCore: LoadedRenderCore | null = null;
    // The native (Tauri IPC) render-core host — torn down on unmount / fatal.
    // Null on the WASM path.
    let nativeHost: NativeRenderCoreHost | null = null;
    // Hides the native canvas layer again (set_canvas_active wiring).
    // Null on the WASM path.
    let nativeCanvasActiveDispose: (() => void) | null = null;
    let nativeCursorDispose: (() => void) | null = null;
    // The canvas render-core uses (the WASM path owns a WebGL surface on it; the
    // native path uses it only for input sizing / geometry — no GL). Removed on
    // unmount / fatal.
    let glCanvas: HTMLCanvasElement | null = null;
    let profilerViewportRelease: (() => void) | null = null;

    function publishProfilerViewport(canvas: HTMLCanvasElement): void {
      profilerViewportRelease?.();
      profilerViewportRelease = registerProfilerCanvasViewport(() => ({
        deviceWidth: canvas.width,
        deviceHeight: canvas.height,
        devicePixelRatio: window.devicePixelRatio || 1,
      }));
    }

    function publishExportChannel(live: LiveEngine): void {
      exportCapabilityRelease?.();
      exportCapabilityRelease = null;
      if (!ownsMain()) return;
      const exportChannel = live.getExportChannel();
      if (exportChannel) {
        exportCapabilityRelease = publishEditorExportChannel(exportChannel);
      }
    }

    /**
     * Wire LocalScene invalidations and font-ready re-renders. Returns teardown.
     */
    function wireAncillary(live: LiveEngine): () => void {
      // Publish the engine's LocalScene so non-canvas code (the property panel's
      // `useLiveEditSession` scrub previews) can mirror onto the SAME overlay the
      // renderer merges. Cleared on teardown below.
      const localScene = live.getLocalScene();
      const releaseLocalScene = publishCurrentLocalScene(localScene, presence);
      // An overlay change invalidates only the nodes it names; the engine
      // decides which changes its own systems already carried into the frame.
      const offLocalScene = localScene?.subscribe((change) =>
        live.invalidateLocalSceneChange(change),
      );
      // The per-user "Play animations" view setting drives program time.
      live.setProgramAnimation?.(
        useCanvasPreferencesStore.getState().programAnimation,
      );
      const offProgramAnimation = useCanvasPreferencesStore.subscribe(
        (state) => live.setProgramAnimation?.(state.programAnimation),
      );

      return () => {
        // The published LocalScene is this engine's — drop it so a scrub after
        // teardown can't mirror onto a dead overlay.
        releaseLocalScene();
        offLocalScene?.();
        offProgramAnimation();
        // Dev-only: the render-core profiler handlers close over the engine, so
        // clear them on teardown — otherwise toggling a profiler checkbox after
        // the engine is gone would call into a destroyed engine. (Whole block is
        // tree-shaken from production.)
        if (
          CANVAS_PROFILER_BUILD &&
          (!session || getCurrentCanvasEngine() === resetPort)
        ) {
          registerFrameMetricsHandler(null);
          registerDebugTilesHandler(null);
          registerPhantomCheckHandler(null);
        }
      };
    }

    /**
     * Tear down whatever engine + backend resources are currently mounted — the
     * WASM GL handle, the native IPC host, the render-core canvas, the engine,
     * and the shared ancillary. Shared by the unmount cleanup and the fatal path.
     * Each `?.` is a no-op for the backend that doesn't own that resource.
     */
    let mirrorRelease: (() => void) | null = null;

    /**
     * The main canvas keeps its last picture of the file on this device, so
     * opening it again can show that picture while the document loads. Only
     * the engine sees the recording host; everything else keeps the real one.
     */
    /** A milestone of opening the file this main canvas shows. */
    function markMainOpening(milestone: OpeningMilestone): void {
      const document = session?.document ?? getCurrentDoc();
      if (ownsMain() && document)
        markOpening(
          workspaceViewIdentity(document.id, getWorkspaceDocumentRef(document))
            .key,
          milestone,
        );
    }

    function recordMirror<Host extends RenderCoreHost>(
      host: Host,
      canvas: HTMLCanvasElement,
    ): Host {
      const store = getSceneMirrorStore();
      const document = session?.document ?? getCurrentDoc();
      if (!ownsMain() || store === null || !document) return host;
      const recorder = recordSceneMirror(host, {
        maxBytes: SCENE_MIRROR_MAX_BYTES,
      });
      mirrorRelease?.();
      mirrorRelease = persistSceneMirror({
        recorder,
        store,
        workspaceId: document.id,
        reference: getWorkspaceDocumentRef(document),
        pageId: () => provider.getActivePageId() ?? null,
        frame: () => {
          const box = canvas.getBoundingClientRect();
          return box.width > 0 && box.height > 0
            ? { x: box.x, y: box.y, width: box.width, height: box.height }
            : null;
        },
        isSettled: () =>
          engine?.getLocalScene()?.isEmpty() !== false &&
          presence.getLocalPresence() === null,
      });
      return recorder.host;
    }

    function teardownCurrentEngine(): void {
      canvasCover.removeProperty('--native-canvas-reveal');
      // The profiler backend is canvas activity, not a sticky capability flag.
      // Reset it for both normal route teardown and fatal backend teardown so a
      // global profiler opened on the dashboard cannot present the last editor
      // canvas as still live.
      const ownsPublication =
        !session || (main && getCurrentCanvasEngine() === resetPort);
      if (import.meta.env.DEV && ownsPublication) setProfilerBackend('loading');
      profilerViewportRelease?.();
      profilerViewportRelease = null;
      mirrorRelease?.();
      mirrorRelease = null;
      ancillaryTeardown?.();
      ancillaryTeardown = null;
      resetPublicationRelease?.();
      resetPublicationRelease = null;
      sessionRendererRelease?.();
      sessionRendererRelease = null;
      resetPort = null;
      exportCapabilityRelease?.();
      exportCapabilityRelease = null;
      if (import.meta.env.DEV && ownsPublication) setDevSamplePixel(null);
      releaseResourceBudget?.();
      releaseResourceBudget = null;
      engine?.destroy();
      engine = null;
      renderCore?.teardown();
      renderCore = null;
      nativeCanvasActiveDispose?.();
      nativeCanvasActiveDispose = null;
      nativeCursorDispose?.();
      nativeCursorDispose = null;
      if (
        nativeHost &&
        container!.dataset.canvasOutput ===
          (nativeHost.outputId ?? session?.descriptor.viewId ?? 'main-canvas')
      )
        delete container!.dataset.canvasOutput;
      nativeHost?.teardown();
      nativeHost = null;
      glCanvas?.remove();
      glCanvas = null;
    }

    /**
     * Reveal the native drawable only once its new scene has presented. The
     * main output survives Page changes, so cover it before each rebind.
     */
    function watchFirstFrame(
      live: RenderCoreCanvasEngine,
      host?: NativeRenderCoreHost,
    ): () => void {
      const watchPages = host !== undefined && main;
      let pending: AbortController | null = null;
      const reveal = () => {
        if (!canPublish()) return;
        if (host)
          canvasCover.setProperty('--native-canvas-reveal', 'transparent');
        state.rendererStatus.getState().markFirstFramePainted();
        markMainOpening('painted');
      };
      const unsubscribePage = watchPages
        ? state.page.subscribe((next, previous) => {
            if (next.activePageId === previous.activePageId) return;
            pending?.abort();
            pending = null;
            canvasCover.removeProperty('--native-canvas-reveal');
            live.requestFirstFrame();
          })
        : undefined;
      const release = live.subscribeFirstFrame(() => {
        if (!watchPages) release();
        if (!canPublish()) return;
        const page = state.page.getState().activePageId;
        if (!host?.awaitPresentedScene) {
          reveal();
          return;
        }
        pending?.abort();
        const frame = new AbortController();
        pending = frame;
        const publish = () => {
          if (frame.signal.aborted) return;
          pending = null;
          if (state.page.getState().activePageId === page) reveal();
        };
        // The reader is bounded. If native presentation feedback is unavailable,
        // let the renderer surface its output or fatal state normally.
        void host.awaitPresentedScene(frame.signal).then(publish, publish);
      });
      return () => {
        pending?.abort();
        unsubscribePage?.();
        release();
      };
    }

    /** Mark render-core ready (clears the pending status). */
    function markReady(): void {
      if (!canPublish()) return;
      state.rendererStatus.getState().setRendererStatus({ kind: 'ready' });
    }

    function publishResetPort(live: LiveEngine): void {
      const clipboard = live.interactions
        ?.getPlugins()
        .find((plugin) => plugin instanceof ClipboardHandler);
      const port: CanvasEngineResetPort = {
        id: `canvas-engine-${nextCanvasEngineId++}`,
        autoLayoutPreview: live.autoLayoutPreview,
        containerLabels: live.containerLabels,
        hideComponentSetOutlines: live.hideComponentSetOutlines?.bind(live),
        pointing: live.pointing,
        sceneReveal: live.sceneReveal,
        landings: live.landings,
        canvasAnimations: live.canvasAnimations,
        waitForImageAsset: (src) => live.waitForImageAsset?.(src) ?? null,
        getLoadedImageBytes: (src) => live.getLoadedImageBytes?.(src),
        dropFiles: clipboard?.dropFiles.bind(clipboard),
        eyedropper:
          live.interactions && glCanvas
            ? createCanvasEyedropperPort(live.interactions, glCanvas)
            : undefined,
        beginReset: () => {
          port.eyedropper?.cancel();
          return live.beginReset();
        },
        endReset: () => live.endReset(),
        resync: () => live.markDirty(),
        settleApplied: () => live.settleToFullApplied(),
        awaitPresentedScene: (signal) => live.awaitPresentedScene(signal),
        subscribePresentationInvalidation: (listener) =>
          live.subscribePresentationInvalidation(listener),
      };
      resetPort = port;
      sessionRendererRelease =
        session?.attachRenderer(port, live.getLocalScene(), {
          snapshot: (nodeId) =>
            live.getTextLayoutSource()?.getLayoutSnapshot(nodeId) ?? null,
          metrics: () => live.getTextLayoutMetricsProvider(),
          exportChannel: () => live.getExportChannel(),
          textLayoutSource: () => live.getTextLayoutSource(),
        }) ?? null;
      if (ownsMain()) resetPublicationRelease = publishOwnedCanvasEngine(port);
    }

    /**
     * Build the render-core engine: create the GL canvas (device-pixel sized),
     * load the WASM + init_gl, construct the engine over the real provider, init.
     * On any failure during the async load it surfaces the typed fatal state.
     */
    function mountRenderCore(): void {
      const dpr = window.devicePixelRatio || 1;
      const canvas = document.createElement('canvas');
      canvas.width = Math.round(container!.clientWidth * dpr);
      canvas.height = Math.round(container!.clientHeight * dpr);
      canvas.style.position = 'absolute';
      canvas.style.inset = '0';
      canvas.style.width = '100%';
      canvas.style.height = '100%';
      canvas.style.touchAction = 'none';
      container!.appendChild(canvas);
      glCanvas = canvas;

      loadRenderCore(canvas, {
        onContextRestored: (reinitOk) => {
          if (!canPublish()) return;
          if (reinitOk) {
            // Legitimate render-core self-recovery — reapply the scene onto the
            // re-acquired context, then publish the new export-host generation.
            // This is resilience, not a fallback.
            const restoredEngine = engine as RenderCoreCanvasEngine | null;
            restoredEngine?.reapplyAfterRestore?.();
            if (restoredEngine) publishExportChannel(restoredEngine);
            if (renderCore) attachResourceBudget(renderCore);
          } else {
            // The re-acquired context couldn't be wrapped — render-core can't
            // paint and there is no fallback backend.
            fatal('WebGL context restore failed');
          }
        },
      })
        .then((loaded) => {
          if (!canPublish()) {
            loaded.teardown();
            canvas.remove();
            if (glCanvas === canvas) glCanvas = null;
            return;
          }
          renderCore = loaded;
          attachResourceBudget(loaded);
          try {
            markMainOpening('engine');
            const engineHost = recordMirror(loaded, canvas);
            const renderEngine = session
              ? session.createRenderCoreEngine(engineHost, canvas)
              : createRenderCoreEngine(engineHost, canvas);
            engine = renderEngine;
            // Initialization is synchronous; it pushes fonts/background/text-layout
            // source internally (see RenderCoreCanvasEngine.init).
            const releaseFirstFrame = watchFirstFrame(renderEngine);
            renderEngine.init(container!, provider, presence);
            markMainOpening('engine-ready');
            const releaseAncillary = wireAncillary(renderEngine);
            ancillaryTeardown = () => {
              releaseFirstFrame();
              releaseAncillary();
            };
            publishResetPort(renderEngine);
            // Register the render-core raster-export channel into the product export
            // seam so runExport's PNG/JPG path reaches a real channel. `null` when
            // the wasm build lacks the export exports → runExport stays never-silent
            // ("raster export unavailable").
            publishExportChannel(renderEngine);
            if (CANVAS_PROFILER_BUILD && ownsMain()) {
              // Dev-only: expose the render-core device-pixel sampler + a settle
              // drive so the e2e image-paint gate can force a fresh frame then
              // assert a node painted a real bitmap.
              setDevSamplePixel(
                (x, y) => {
                  const color = loaded.samplePixel(x, y);
                  return color
                    ? {
                        r: Math.round(color.r * 255),
                        g: Math.round(color.g * 255),
                        b: Math.round(color.b * 255),
                        a: Math.round(color.a * 255),
                      }
                    : null;
                },
                () => renderEngine.settleToFull(),
              );
              setProfilerBackend('render-core');
              publishProfilerViewport(canvas);
              registerFrameMetricsHandler((watching) =>
                renderEngine.setFrameMetricsSink(
                  watching
                    ? (sample) =>
                        publishFrameMetrics(profilerFrameFromSample(sample))
                    : null,
                ),
              );
              registerDebugTilesHandler((on) => renderEngine.setDebugTiles(on));
              registerPhantomCheckHandler((on) =>
                renderEngine.setPhantomCheck(on),
              );
            }
            markReady();
          } catch (err) {
            fatal('render-core engine init threw', err);
          }
        })
        .catch((err) => {
          // loadRenderCore rejected (WASM fetch, GL acquire, or init_gl non-zero).
          fatal('render-core failed to load', err);
        });
    }

    /**
     * Build the native render-core engine over the Tauri IPC host. There is NO GL
     * canvas here — the native Metal layer paints BENEATH the webview — but
     * `createRenderCoreEngine` still needs a DOM canvas for input sizing +
     * ResizeObserver geometry. So we create the SAME element the WASM path does,
     * MINUS `loadRenderCore`'s GL acquisition; it stays visually transparent, and
     * each native layer receives this view's CSS rect and device density.
     * If the Tauri host can't be constructed (IPC absent), its init throws, or the
     * host dies mid-session (`onHostDead`), we surface the typed fatal state —
     * there is no fallback rung to descend to.
     *
     * The engine is started only after `host.whenReady`, which is the same shape
     * the WASM path has always had (nothing is projected until `loadRenderCore`
     * resolves) and for the same reason: the native host also holds an
     * in-webview render-core, for text MEASUREMENT, and Scene Geometry writes no
     * text box at all while there is no measurement authority. A node created in
     * that window would keep the size it was seeded with — `0 × 0` for a
     * click-created text node — because nothing would mark it dirty again.
     */
    function mountNative(): void {
      if (cancelled) return;
      if (renderer.kind !== 'native') return;
      const dpr = window.devicePixelRatio || 1;
      const canvas = document.createElement('canvas');
      canvas.width = Math.round(container!.clientWidth * dpr);
      canvas.height = Math.round(container!.clientHeight * dpr);
      canvas.style.position = 'absolute';
      canvas.style.inset = '0';
      canvas.style.width = '100%';
      canvas.style.height = '100%';
      canvas.style.touchAction = 'none';
      container!.appendChild(canvas);
      glCanvas = canvas;

      if (renderer.restoreCursorAfterShortcut) {
        const restoreAfterKey = (event: KeyboardEvent): void => {
          if (!canvas.matches(':hover') || isInputOwnedEvent(event)) {
            return;
          }
          renderer.restoreCursorAfterShortcut?.();
        };
        window.addEventListener('keyup', restoreAfterKey);
        nativeCursorDispose = () =>
          window.removeEventListener('keyup', restoreAfterKey);
      }

      let host;
      try {
        host = renderer.createHost({
          outputId: session?.descriptor.viewId,
          // Native IPC is asynchronous. Do not publish a ready renderer until
          // Rust has acknowledged the first complete scene delta.
          onReady: markReady,
          // Mid-session native death (IPC hard-failure) is fatal — there is no
          // lower rung. Surfaces the typed fatal state.
          onHostDead: (reason) => fatal(`native render host died (${reason})`),
        });
      } catch (err) {
        fatal('native render host init threw', err);
        return;
      }
      nativeHost = host;
      // Constructed above so its own preparation is already in flight; started
      // below only once that preparation has landed.
      void Promise.resolve(host.whenReady?.()).then(
        () => startNativeEngine(host, canvas),
        (err) => fatal('native render host failed to prepare', err),
      );
    }

    /** Build and start the engine over an already-prepared native host. */
    function startNativeEngine(
      host: NativeRenderCoreHost,
      canvas: HTMLCanvasElement,
    ): void {
      if (!canPublish() || host !== nativeHost) {
        if (host === nativeHost) teardownCurrentEngine();
        return;
      }
      try {
        attachResourceBudget(host);
        container!.dataset.canvasOutput =
          host.outputId ?? session?.descriptor.viewId ?? 'main-canvas';
        markMainOpening('engine');
        const engineHost = recordMirror(host, canvas);
        const renderEngine = session
          ? session.createRenderCoreEngine(engineHost, canvas)
          : createRenderCoreEngine(engineHost, canvas);
        engine = renderEngine;
        // Initialization is synchronous; it pushes fonts/background/text-layout
        // source internally (see RenderCoreCanvasEngine.init).
        const releaseFirstFrame = watchFirstFrame(renderEngine, host);
        renderEngine.init(container!, provider, presence);
        markMainOpening('engine-ready');
        const releaseAncillary = wireAncillary(renderEngine);
        ancillaryTeardown = () => {
          releaseFirstFrame();
          releaseAncillary();
        };
        publishResetPort(renderEngine);
        // Native supplies the same addressed, cancellable export channel as web.
        publishExportChannel(renderEngine);
        // Geometry and visibility use the same owned host queue as frames.
        // The density watcher also republishes rects on DPR-only changes.
        const publishRect = () => {
          if (!canvas.isConnected) return;
          publishOrigin();
          const rect = canvas.getBoundingClientRect();
          const openingRect = opening?.getBoundingClientRect();
          const clipped =
            openingRect &&
            (openingRect.x !== rect.x ||
              openingRect.y !== rect.y ||
              openingRect.width !== rect.width ||
              openingRect.height !== rect.height);
          devTrace('canvas-output.rect', () => ({
            outputId:
              host.outputId ?? session?.descriptor.viewId ?? 'main-canvas',
            rect: {
              x: rect.x,
              y: rect.y,
              width: rect.width,
              height: rect.height,
            },
            opening: openingRect
              ? {
                  x: openingRect.x,
                  y: openingRect.y,
                  width: openingRect.width,
                  height: openingRect.height,
                }
              : null,
            clipped: !!clipped,
            main: !!main,
          }));
          host.setCanvasRect?.({
            x: rect.x,
            y: rect.y,
            width: rect.width,
            height: rect.height,
            dpr: window.devicePixelRatio || 1,
            viewportHeight: window.innerHeight,
            viewportWidth: window.innerWidth,
            contentAnchor: main ? 'left' : 'right',
            contentSizing:
              codeGroup() === 'code' || (main && codeMode?.getMode() === 'code')
                ? 'scale'
                : undefined,
            clip:
              clipped && openingRect
                ? {
                    x: openingRect.x,
                    y: openingRect.y,
                    width: openingRect.width,
                    height: openingRect.height,
                  }
                : undefined,
          });
        };
        // Observe the opening too: divider movement changes the native mask,
        // while the engine's density watcher sees an unchanged Main surface.
        const geometryWatcher = installCanvasDensityWatcher(
          opening ?? container!,
          publishRect,
        );
        const stopPlacement = opening
          ? observeOpeningPlacement(opening, publishRect)
          : undefined;
        publishRect();
        const releaseActive = wireCanvasActive(
          host,
          host.outputId ?? session?.descriptor.viewId,
          budgetVisibility,
        );
        nativeCanvasActiveDispose = () => {
          geometryWatcher.destroy();
          stopPlacement?.();
          releaseActive?.();
        };
        if (CANVAS_PROFILER_BUILD && ownsMain()) {
          // No `setDevSamplePixel` on native: the eyedropper read-back is async
          // (IPC), while the dev sampler hook is synchronous.
          setProfilerBackend('render-core');
          publishProfilerViewport(canvas);
          registerFrameMetricsHandler((watching) =>
            renderEngine.setFrameMetricsSink(
              watching
                ? (sample) =>
                    publishFrameMetrics(profilerFrameFromSample(sample))
                : null,
            ),
          );
          registerDebugTilesHandler((on) => renderEngine.setDebugTiles(on));
          registerPhantomCheckHandler((on) => renderEngine.setPhantomCheck(on));
        }
      } catch (err) {
        fatal('native render host init threw', err);
      }
    }

    const stopWebPlacement =
      renderer.kind !== 'native' && opening
        ? observeOpeningPlacement(opening, publishOrigin)
        : undefined;

    // The parent workspace unmounts before its canvas child. Stop every
    // document consumer while the scene and current doc are still published.
    const dispose = (): void => {
      if (cancelled) return;
      cancelled = true;
      releaseStyleReadiness?.();
      releaseStyleReadiness = null;
      detachAccessibility();
      stopWebPlacement?.();
      resizeObserver.disconnect();
      teardownCurrentEngine();
      if (!editorSpace) resourceBudgets.dispose();
    };
    const releaseRendererOwner = session?.ownRenderer(dispose);
    signal.addEventListener('abort', dispose, { once: true });

    // Backend sizing and synchronous engine initialization both consume styles.
    // A loaded native/WASM host alone does not establish that CSS is applied.
    if (!cancelled && !signal.aborted)
      releaseStyleReadiness = runWhenCanvasStylesReady(
        container.ownerDocument,
        signal,
        () => {
          if (cancelled || signal.aborted) return;
          detachAccessibility = attachCanvasAccessibility(container, provider, {
            getLocalScene: () => getCurrentLocalScene(presence),
            subscribeLocalScene: (listener) =>
              subscribeCurrentLocalScene(listener, presence),
          });
          publishOrigin();
          resizeObserver.observe(container);
          if (renderer.kind === 'native') mountNative();
          else mountRenderCore();
        },
        (error) => fatal('Required canvas styles are unavailable', error),
      );

    return () => {
      signal.removeEventListener('abort', dispose);
      dispose();
      releaseRendererOwner?.();
    };
  });
}
