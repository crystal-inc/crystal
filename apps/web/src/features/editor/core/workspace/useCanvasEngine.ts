/**
 * Initializes the live canvas engine inside the given container ref and wires:
 *  - the preview consumer (subscribes to bridge preview payloads, applies
 *    them as LocalScene ghosts, re-installs on page switch)
 *  - canvas viewport-size tracking (ResizeObserver → useCanvasViewportSizeStore)
 *  - font-ready re-renders (CSS `loadingdone` + MSDF registration)
 *
 * Which engine runs is THE FLIP (`resolveCanvasBackend`): PixiJS `CanvasEngine`,
 * the WASM-backed `RenderCoreCanvasEngine`, or the native (Tauri Metal) fork —
 * same forked engine over an IPC host. All receive the SAME production
 * `stateProvider` / `presenceProvider`, so committing gestures mutate the real
 * document regardless of backend.
 *
 * Backends form a one-way fallback ladder: `render-core-native → render-core
 * (wasm) → pixi`. If a rung's init fails — OR it dies mid-session (WASM context
 * loss, native IPC hard-failure) — the hook descends to the next rung for the
 * rest of the session WITHOUT bricking the editor (the document is never
 * touched; every render-core backend is read-only over it). It never climbs back
 * up. PixiJS is the terminal rung.
 *
 * Returns nothing — the engine takes over the DOM container on mount and
 * cleans up (engine, GL canvas, WASM, observer, subscriptions) on unmount.
 *
 * Mount ONCE at the editor's canvas root.
 */

import type { RefObject } from 'react';
import { useMountEffect } from '@repo/shared/react';
import { onMsdfRegistered, type RenderCoreCanvasEngine, type CanvasEngine } from '@repo/renderer';
import { createEngine, createRenderCoreEngine } from '@/features/editor/core/engine/setupEngine';
import { installDevCanvasHooks } from '@/features/editor/core/workspace/installDevCanvasHooks';
import { createStateProvider } from '@/features/editor/core/engine/stateProvider';
import { presenceProvider } from '@/features/editor/core/engine/presenceProvider';
import { setCurrentLocalScene } from '@/features/editor/core/engine/currentLocalScene';
import { resolveCanvasBackend, type CanvasBackend } from '@/features/editor/core/engine/engineFlip';
import { setActiveExportChannel } from '@/features/editor/core/engine/activeExportChannel';
import { createTauriRenderCoreHost } from '@/features/editor/core/engine/hosts/tauriRenderCoreHost';
import { wireCanvasRect } from '@/features/editor/core/engine/hosts/wireCanvasRect';
import { loadRenderCore, type LoadedRenderCore } from '@/features/editor/core/engine/renderCore/loadRenderCore';
import { useSceneStore } from '@/features/editor/core/stores/scene';
import { useCanvasViewportSizeStore } from '@/features/editor/core/stores/canvasViewportSize';
import { useAiPreviewStore } from '@/features/editor/core/stores/aiPreview';
import { installPreviewConsumer } from '@/features/editor/core/preview/installPreviewConsumer';
import { setDevSamplePixel } from '@/features/editor/core/workspace/devDebug';
import {
  attachCanvasAccessibility,
  type AccessibilityStateProvider,
} from '@/features/editor/core/accessibility';
import { canvasBackendStatus } from '@/features/editor/core/engine/canvasBackendStatus';
import {
  publishFrameMetrics,
  setProfilerBackend,
  registerDebugTilesHandler,
  registerPhantomCheckHandler,
} from '@/features/editor/devtools/profiler/frameMetricsBus';

/**
 * The minimal engine surface the ancillary wiring (font re-render listeners +
 * the preview consumer) depends on — shared verbatim by both backends.
 */
interface LiveEngine {
  markDirty(): void;
  getLocalScene(): ReturnType<CanvasEngine['getLocalScene']>;
  destroy(): void;
}

export function useCanvasEngine(containerRef: RefObject<HTMLDivElement | null>): void {
  useMountEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    let cancelled = false;
    canvasBackendStatus.set('loading');

    // Production state/presence — the SAME instances both backends receive, so
    // committing gestures (drag/resize/create/…) route through `doc.atomic`.
    const provider = createStateProvider();
    // `createStateProvider().getGraph()` is typed `SceneGraphLike` by the renderer
    // contract, but production always returns the observable page `SceneGraph` the
    // a11y controller subscribes to via `subscribeAll`. Assert that once here, at
    // the composition root where the concrete provider is created.
    const detachAccessibility = attachCanvasAccessibility(
      container,
      provider as unknown as AccessibilityStateProvider,
    );

    // Track CSS size of the canvas mount for viewport-focus math (shared).
    useCanvasViewportSizeStore.getState().setSize(container.clientWidth, container.clientHeight);
    const resizeObserver = new ResizeObserver(([entry]) => {
      if (!entry) return;
      const { width, height } = entry.contentRect;
      useCanvasViewportSizeStore.getState().setSize(width, height);
    });
    resizeObserver.observe(container);

    // The currently-mounted engine + its post-init ancillary teardown. Re-pointed
    // on a mid-session fallback (fork → PixiJS).
    let engine: LiveEngine | null = null;
    let ancillaryTeardown: (() => void) | null = null;
    // Render-core's loaded handle (GL context + WASM) — torn down on unmount /
    // fallback. Null on the native + PixiJS paths.
    let renderCore: LoadedRenderCore | null = null;
    // The native (Tauri IPC) render-core host — torn down on unmount / fallback.
    // Null on the WASM + PixiJS paths.
    let nativeHost: ReturnType<typeof createTauriRenderCoreHost> | null = null;
    // Disconnects the native canvas-rect ResizeObserver (set_canvas_rect wiring).
    // Null on the WASM + PixiJS paths.
    let nativeCanvasRectDispose: (() => void) | null = null;
    // The canvas render-core uses (the WASM path owns a WebGL surface on it; the
    // native path uses it only for input sizing / geometry — no GL). Removed on
    // unmount / fallback. Null on the PixiJS path.
    let glCanvas: HTMLCanvasElement | null = null;
    // The rung currently mounted (or being mounted). Fallbacks are one-way per
    // rung: a straggler fallback from a rung we've already left (its `from` no
    // longer equals this) is ignored, so a failing backend can never flicker.
    let currentBackend: CanvasBackend | null = null;

    /**
     * Wire the post-init ancillary every backend shares: font-ready re-renders
     * + the preview consumer (re-installed on page switch). Returns its teardown.
     */
    function wireAncillary(live: LiveEngine): () => void {
      // Publish the engine's LocalScene so non-canvas code (the property panel's
      // `useLiveGesture` scrub previews) can mirror onto the SAME overlay the
      // renderer merges. Cleared on teardown / fallback below.
      setCurrentLocalScene(live.getLocalScene());

      // Google fonts (e.g. from a .fig import) load asynchronously; text
      // measured before the face arrives renders in a fallback. Re-sync the
      // whole scene whenever any font finishes loading so glyphs reflow into the
      // real typeface.
      const onFontsLoaded = (): void => live.markDirty();
      document.fonts?.addEventListener?.('loadingdone', onFontsLoaded);

      // MSDF BitmapFonts (baked by the dynamic SDF worker; see sdfPrewarm)
      // register OUTSIDE `document.fonts` — they live in PixiJS's Cache, not the
      // CSS FontFaceSet. Without this kick the engine never knows to retry a text
      // node whose first recompute happened before its MSDF landed, and the run
      // renders blank until something else dirties it.
      const offMsdf = onMsdfRegistered(() => live.markDirty());

      // Wire the preview consumer for the active page; re-install on page switch.
      let previewCtrl: AbortController | null = null;
      let installedGraph: unknown = null;

      function reconcile(): void {
        // Fast-return when the graph identity hasn't changed — the scene store
        // fires for any field change (selection version, page id, …), not just
        // graph swaps. Without this guard we'd tear down + reinstall the consumer
        // on every unrelated store update.
        const sceneGraph = useSceneStore.getState().graph;
        if (sceneGraph === installedGraph && previewCtrl && sceneGraph !== null) return;
        previewCtrl?.abort();
        previewCtrl = null;
        installedGraph = null;
        if (!sceneGraph) return;

        const localScene = live.getLocalScene();
        if (!localScene) return;

        previewCtrl = new AbortController();
        installedGraph = sceneGraph;
        installPreviewConsumer({
          presence: presenceProvider,
          sceneGraph,
          localScene,
          signal: previewCtrl.signal,
          // Bridge-specific key pattern lives in the caller, not the generic
          // consumer. Currently the only producer is @repo/ai/bridge, which
          // writes payloads under 'ai/preview/<runId>'.
          keyPattern: 'ai/preview/*',
          // Mirror preview-active state into a session-local store so the host UI
          // (e.g. AutocompleteExperiment's key-hint chip) can show / hide in
          // lockstep with the overlay.
          onPreviewActiveChange: useAiPreviewStore.getState().setGhostVisible,
        });

        // LocalScene mutations are visible to the renderer only via dirty pull.
        const offLocalScene = localScene.subscribe(() => live.markDirty());
        previewCtrl.signal.addEventListener('abort', offLocalScene, { once: true });
      }

      reconcile();
      const unsubScene = useSceneStore.subscribe(reconcile);

      return () => {
        // The published LocalScene is this engine's — drop it so a scrub after
        // teardown / fallback can't mirror onto a dead overlay.
        setCurrentLocalScene(null);
        document.fonts?.removeEventListener?.('loadingdone', onFontsLoaded);
        offMsdf();
        unsubScene();
        previewCtrl?.abort();
        previewCtrl = null;
        installedGraph = null;
        // Dev-only: the render-core profiler handlers close over the engine, so
        // clear them on teardown/fallback — otherwise toggling a profiler
        // checkbox after the fork is gone would call into a destroyed engine.
        // (Whole block is tree-shaken from production.)
        if (import.meta.env.DEV) {
          registerDebugTilesHandler(null);
          registerPhantomCheckHandler(null);
        }
      };
    }

    /** Build the PixiJS engine + wire ancillary once its async init resolves. */
    function mountPixi(): void {
      if (cancelled) return;
      currentBackend = 'pixi';
      const pixi = createEngine();
      engine = pixi;
      pixi.init(container!, provider, presenceProvider).then(() => {
        if (cancelled) {
          pixi.destroy();
          return;
        }
        ancillaryTeardown = wireAncillary(pixi);
        // Under the PixiJS kill-switch there are no render-core metrics — tell the
        // profiler overlay to degrade (dev-only).
        if (import.meta.env.DEV) setProfilerBackend('pixi');
        // Dev-only canvas debug hooks (window.__fitContent/__focusRect/__focusNode/
        // __setPage/__PIXI_APP__) for console + headless screenshot driving. PixiJS
        // path only — they expose the Pixi Application; stripped from prod by the DEV guard.
        if (import.meta.env.DEV) installDevCanvasHooks(pixi, provider);
        canvasBackendStatus.set('pixi');
      }).catch((err) => {
        if (!cancelled) console.error('CanvasEngine init failed:', err);
      });
    }

    /**
     * Tear down whatever engine + backend resources are currently mounted — the
     * WASM GL handle, the native IPC host, the render-core canvas, the
     * fork/Pixi engine, and the shared ancillary. Shared by the unmount cleanup
     * and every fallback. Each `?.` is a no-op for the backends that don't own
     * that resource.
     */
    function teardownCurrentEngine(): void {
      canvasBackendStatus.set('loading');
      ancillaryTeardown?.();
      ancillaryTeardown = null;
      // The fork owned the raster-export channel — clear it so PNG/JPG export
      // reports never-silent ("unavailable") instead of calling a torn-down engine
      // (PixiJS has no export channel).
      setActiveExportChannel(null);
      if (import.meta.env.DEV) setDevSamplePixel(null);
      engine?.destroy();
      engine = null;
      renderCore?.teardown();
      renderCore = null;
      nativeCanvasRectDispose?.();
      nativeCanvasRectDispose = null;
      nativeHost?.teardown();
      nativeHost = null;
      glCanvas?.remove();
      glCanvas = null;
    }

    /**
     * Descend one rung of the fallback ladder after `from` fails or dies:
     * native → wasm, wasm → pixi (pixi is terminal). The document is untouched —
     * every render-core backend is read-only over the scene — so the user keeps
     * editing seamlessly. One-way: a straggler fallback whose `from` no longer
     * matches the mounted rung (e.g. a late native IPC rejection arriving after
     * we already descended to wasm) is ignored, so a failing backend can't
     * flicker or climb back up.
     */
    function fallbackFrom(from: CanvasBackend, reason: string, err?: unknown): void {
      if (cancelled || currentBackend !== from) return;
      canvasBackendStatus.set('loading');
      // [TRAIL-DEBUG] record the full descent so a headless probe can read it.
      const __d = (window as unknown as { __BACKEND_DEBUG?: Record<string, unknown> }).__BACKEND_DEBUG;
      if (__d) {
        __d.fellBack = true;
        __d.fallbackReason = `${reason}: ${err instanceof Error ? err.message : String(err)}`;
        const descent = (__d.descent as string[] | undefined) ?? [];
        descent.push(`${from}: ${reason}`);
        __d.descent = descent;
      }
      console.warn(`[useCanvasEngine] ${from} unavailable — descending: ${reason}`, err);
      teardownCurrentEngine();
      if (from === 'render-core-native') mountRenderCore();
      else if (from === 'render-core') mountPixi();
      // 'pixi' is terminal — there is no lower rung.
    }

    /**
     * Build the render-core fork: create the GL canvas (device-pixel sized),
     * load the WASM + init_gl, construct the fork over the REAL provider, init.
     * On any failure during the async load it falls back to PixiJS.
     */
    function mountRenderCore(): void {
      currentBackend = 'render-core';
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
          if (cancelled) return;
          if (reinitOk) {
            (engine as RenderCoreCanvasEngine | null)?.reapplyAfterRestore?.();
          } else {
            // The re-acquired context couldn't be wrapped — the fork can't
            // paint. Descend so the session isn't a black canvas.
            fallbackFrom('render-core', 'WebGL context restore failed');
          }
        },
      }).then((loaded) => {
        if (cancelled) {
          loaded.teardown();
          canvas.remove();
          if (glCanvas === canvas) glCanvas = null;
          return;
        }
        renderCore = loaded;
        try {
          const fork = createRenderCoreEngine(loaded, canvas);
          engine = fork;
          // The fork's init is synchronous; it pushes fonts/background/text-layout
          // source internally (see RenderCoreCanvasEngine.init).
          fork.init(container!, provider, presenceProvider);
          ancillaryTeardown = wireAncillary(fork);
          // Register the render-core RASTER-EXPORT channel into apps/web's export
          // seam (X2 → Phase-7 export E) so runExport's PNG/JPG path reaches a real
          // channel. Bound to the fork's private wasm module + live delta serializer
          // — resolved at call time, so it stays correct across page switches.
          // Cleared on fallback / unmount (below), mirroring the text-layout source.
          // `null` when the wasm build lacks the export exports → runExport stays
          // never-silent ("raster export unavailable"). NOT a dev-only feature.
          setActiveExportChannel(fork.getExportChannel());
          // Dev-only: expose the render-core device-pixel sampler + a settle
          // drive so the e2e image-paint gate can force a fresh frame (the GL
          // surface doesn't preserve the drawing buffer) then assert a node
          // painted a real bitmap.
          if (import.meta.env.DEV) {
            setDevSamplePixel(
              (x, y) => loaded.samplePixel(x, y),
              () => fork.settleToFull(),
            );
            // Feed the perf-overlay bus: each rendered frame's render-core metrics
            // flow through the engine sink to the profiler. Zero-cost in prod
            // (this whole block is stripped) and when no overlay subscribes.
            setProfilerBackend('render-core');
            fork.setFrameMetricsSink((sample) =>
              publishFrameMetrics({
                snapshot: sample.snapshot,
                timestampMs: sample.timestampMs,
                deltaMs: sample.deltaMs,
                tsEngine: sample.tsEngine,
              }),
            );
            // Let the profiler's tile-debug checkbox drive render-core's overlay.
            registerDebugTilesHandler((on) => fork.setDebugTiles(on));
            // Let the profiler's phantom-check checkbox drive render-core's probe.
            registerPhantomCheckHandler((on) => fork.setPhantomCheck(on));
          }
          canvasBackendStatus.set('render-core');
        } catch (err) {
          fallbackFrom('render-core', 'render-core engine init threw', err);
        }
      }).catch((err) => {
        // loadRenderCore rejected (WASM fetch, GL acquire, or init_gl non-zero).
        fallbackFrom('render-core', 'render-core failed to load', err);
      });
    }

    /**
     * Build the native render-core fork over the Tauri IPC host. There is NO GL
     * canvas here — the native Metal layer paints BENEATH the webview — but
     * `createRenderCoreEngine` still needs a DOM canvas for input sizing +
     * ResizeObserver geometry. So we create the SAME element the WASM path does,
     * MINUS `loadRenderCore`'s GL acquisition (no `getContext`, no context-loss
     * listeners); it stays visually transparent, and Phase 3 wires the actual
     * native layer geometry through the host's `setCanvasRect` (set_canvas_rect).
     * If the Tauri host can't be constructed (IPC absent) or its init throws — or
     * the host dies mid-session (`onHostDead`) — we descend to the WASM fork.
     */
    function mountNative(): void {
      if (cancelled) return;
      currentBackend = 'render-core-native';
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

      try {
        const generation: {
          host?: ReturnType<typeof createTauriRenderCoreHost>;
          fork?: RenderCoreCanvasEngine;
        } = {};
        const host = createTauriRenderCoreHost({
          // Native is not usable merely because construction succeeded. Publish
          // it only after the host acknowledges the fork's first delta batch,
          // and ignore callbacks from an older/torn-down mount generation.
          onReady: () => {
            if (
              cancelled
              || currentBackend !== 'render-core-native'
              || nativeHost !== generation.host
              || engine !== generation.fork
            ) return;
            canvasBackendStatus.set('render-core-native');
          },
          // Mid-session native death (IPC hard-failure) descends to the WASM fork
          // for the rest of the session. One-way (see `fallbackFrom`).
          onHostDead: (reason) =>
            fallbackFrom('render-core-native', `native host died (${reason})`),
        });
        generation.host = host;
        nativeHost = host;
        const fork = createRenderCoreEngine(host, canvas);
        generation.fork = fork;
        engine = fork;
        // The fork's init is synchronous; it pushes fonts/background/text-layout
        // source internally (see RenderCoreCanvasEngine.init).
        fork.init(container!, provider, presenceProvider);
        ancillaryTeardown = wireAncillary(fork);
        // Raster-export parity: the native fork's getExportChannel() returns an
        // async ExportChannel over the Tauri `export_node` IPC (X2), so PNG/JPG
        // export works on native too. Arms the same seam mountRenderCore does.
        setActiveExportChannel(fork.getExportChannel());
        // Align the native Metal layer to the webview canvas: push its CSS rect +
        // dpr once now and on every layout change (set_canvas_rect). No-op on the
        // other backends (this path only).
        nativeCanvasRectDispose = wireCanvasRect(host, canvas);
        if (import.meta.env.DEV) {
          // No `setDevSamplePixel` on native: the eyedropper read-back is async
          // (IPC), while the dev sampler hook is synchronous — Phase 3 wires it.
          setProfilerBackend('render-core');
          fork.setFrameMetricsSink((sample) =>
            publishFrameMetrics({
              snapshot: sample.snapshot,
              timestampMs: sample.timestampMs,
              deltaMs: sample.deltaMs,
              tsEngine: sample.tsEngine,
            }),
          );
          registerDebugTilesHandler((on) => fork.setDebugTiles(on));
          registerPhantomCheckHandler((on) => fork.setPhantomCheck(on));
        }
      } catch (err) {
        fallbackFrom('render-core-native', 'native host init threw', err);
      }
    }

    // [TRAIL-DEBUG] expose the backend decision + fallback reason so a headless
    // Playwright session can confirm which renderer actually mounted.
    if (import.meta.env.DEV) {
      (window as unknown as { __BACKEND_DEBUG?: unknown }).__BACKEND_DEBUG = {
        resolved: resolveCanvasBackend(),
        viteFlag: import.meta.env.VITE_RENDER_CORE ?? '(undefined)',
        urlOverride: new URLSearchParams(window.location.search).get('renderer'),
        lsOverride: (() => { try { return window.localStorage.getItem('renderer'); } catch { return 'THREW'; } })(),
        mounted: null,
        fellBack: false,
        fallbackReason: null,
        descent: [],
      };
    }
    const __dbg = (window as unknown as { __BACKEND_DEBUG?: Record<string, unknown> }).__BACKEND_DEBUG;
    const backend = resolveCanvasBackend();
    if (__dbg) __dbg.mounted = `${backend}(attempt)`;
    if (backend === 'render-core-native') {
      mountNative();
    } else if (backend === 'render-core') {
      mountRenderCore();
    } else {
      mountPixi();
    }

    return () => {
      cancelled = true;
      detachAccessibility();
      resizeObserver.disconnect();
      teardownCurrentEngine();
    };
  });
}
