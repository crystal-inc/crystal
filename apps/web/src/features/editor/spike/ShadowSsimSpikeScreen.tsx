/**
 * Task 9c.1 — SHADOW render + SSIM dual-render parity harness (the flip's
 * parity-verification backbone).
 *
 * THROWAWAY measurement harness. Before the flip we must KNOW render-core matches
 * (or intentionally improves on) PixiJS for every drawing domain. This screen
 * renders BOTH renderers from the SAME scene at the SAME viewport:
 *   - PixiJS — the production `CanvasEngine`, mounted on its own canvas,
 *   - render-core — the forked `RenderCoreCanvasEngine` (Skia/Rust/WASM), OFFSCREEN
 *     on its own GL canvas.
 * It captures both framebuffers (PixiJS via `engine.captureFrame()` →
 * `extract.pixels`; render-core via `core.sampleFrame(W, H)`), computes a windowed
 * SSIM between them, attributes every divergent region to the node-kind(s)
 * underneath (via the engine SpatialIndex's projected AABBs), and classifies each
 * divergence as PARITY-class (must match — a failure to fix) or RE-BASELINE-class
 * (text/blur/shadow/gradient — Skia is the authority, flagged for human sign-off).
 *
 * Runs the seeded `SHADOW_CORPUS` (mixed / instances / effects / text / real-file
 * at several cameras) and accumulates a scorecard on `window.__SHADOW_SSIM__` for
 * a Playwright driver. ZERO user risk — the render-core frame is never shown to a
 * user; this whole route is dev-only verification.
 */
import { useRef, useState } from 'react';
import { useMountEffect } from '@repo/shared/react';
import { WorkspaceDoc } from '@repo/workspace';
import type { SceneGraph } from '@repo/engine/scene';
import type { ViewportState } from '@repo/engine/geometry';
import type { CanvasStateProvider } from '@repo/renderer';
import { CanvasEngine, type NodeSyncRenderer, type RenderCoreCanvasEngine } from '@repo/renderer';
import { computeSsim } from '@repo/renderer/render-core/ssim';
import {
  attributeDivergence,
  parityVerdict,
  type DivergentRegion,
} from '@repo/renderer/render-core/parityAttribution';
import { projectNodeBoxes } from '@repo/renderer/render-core/projectNodeBoxes';
import { projectLabelBoxes } from '@repo/renderer/render-core/projectLabelBoxes';
import { SHADOW_CORPUS, type CorpusCamera } from '@repo/renderer/render-core/shadowCorpus';
import { createEngine, createRenderCoreEngine } from '../core/engine/setupEngine';
import { presenceProvider } from '../core/engine/presenceProvider';
import { buildBenchScene, type BenchSceneId } from '../bench/buildBenchScene';
import { loadRenderCore, type LoadedRenderCore } from '@/features/editor/core/engine/renderCore/loadRenderCore';
import { bootstrapBundledFonts } from '../core/fonts/bootstrapWebFonts';

const CANVAS_W = 800;
const CANVAS_H = 600;
/** Windowed-SSIM params: 8×8 non-overlapping windows. */
const SSIM_WINDOW = 8;
/** Parity gate: a window below this SSIM is a divergence worth attributing. */
const PARITY_SSIM_GATE = 0.995;
/**
 * A parity-class region larger than this (device px²) fails the gate. Aligned with
 * the cap every `parityAttribution.test.ts` synthetic validates against (256 = 16×16),
 * so the live gate is no MORE permissive than what the unit suite proves safe (B#8).
 * The old 1024 (32×32) was 4× looser than the tested cap — a 257–1024px² shifted /
 * interior bug would have passed the harness while the synthetics never exercised
 * that band. 256 is the safer, proven floor (a 320px² interior block FAILS — see the
 * "B#8 — gate cap alignment" boundary synthetic).
 */
const MAX_PARITY_REGION_PX2 = 256; // 16×16 — matches the tested attribution cap.

/** One scorecard row: a scene at a camera, with its SSIM + classified divergence. */
interface ScorecardRow {
  scene: string;
  sceneId: string;
  camera: string;
  mssim: number;
  parityPass: boolean;
  parityFailures: SerializableRegion[];
  reBaselineRegions: SerializableRegion[];
  /**
   * Whether render-core's timesliced tile schedule fully drained (reached a Full
   * frame) before the framebuffer was captured. `false` means the MSSIM was taken
   * on a half-painted frame — the number is NOT trustworthy (a 9c.1-style drain
   * artifact), surfaced as a finding rather than a real parity verdict.
   */
  settled: boolean;
  note: string;
}

interface SerializableRegion {
  x: number;
  y: number;
  width: number;
  height: number;
  areaPx2: number;
  worstSsim: number;
  kinds: string[];
  parityClass: string;
  /** True when this re-baseline region is antialiased-edge drift (not content). */
  aaEdge: boolean;
}

interface ShadowGlobal {
  ready: boolean;
  /** Run the whole seeded corpus, returns when done. */
  runCorpus?: () => Promise<ScorecardRow[]>;
  /** Run one corpus scene by id (all its cameras). */
  runScene?: (sceneId: string) => Promise<ScorecardRow[]>;
  /** Debug probe — capture both buffers raw and report luma stats (diagnostics). */
  debugCapture?: () => Record<string, unknown>;
  /** Diagnostic — the two diffOne-path captures as PNG data URLs (eyeball the scored buffers). */
  debugCaptureRaw?: () => { rc: string | null; px: string | null };
  /**
   * Diagnostic — at the CURRENT viewport, capture both frames and report per-region
   * mean RGB for each renderer + whether shifting render-core by ±1px improves SSIM
   * (the test for "is this a coherent sub-pixel registration drift vs a real bug").
   */
  debugRegion?: (x: number, y: number, w: number, h: number) => Record<string, unknown>;
  /** Diagnostic — switch scene + apply a specific camera (so debugRegion can probe it). */
  debugApplyCamera?: (sceneId: string, cam: { x: number; y: number; scale: number }) => Promise<boolean>;
  /** Diagnostics (zoom-flicker probe, 2026-07-03) — RAW camera set: no settle,
   *  no frame waits; lets an external driver run a LIVE zoom sweep frame-by-frame
   *  exactly like a user gesture (debugApplyCamera settles each step, which hides
   *  in-gesture behavior). Pair with `readMetrics`/`samplePx` per rAF. */
  setCamera?: (cam: { x: number; y: number; scale: number }) => void;
  /** Diagnostics — render-core frame metrics passthrough (effectRebakes, frameType, …). */
  readMetrics?: () => unknown;
  /** Diagnostics — single device-pixel readback off render-core's surface. */
  samplePx?: (x: number, y: number) => { r: number; g: number; b: number; a: number } | null;
  /** SETTLED-vs-COLD self-consistency: settled frame must equal a cold re-render
   *  of the same viewport (stale/retained tile leakage detector). */
  selfConsistency?: (
    sceneId: string,
    cam: { x: number; y: number; scale: number },
  ) => Promise<
    | { totalPx: number; diffPx: number; maxChannelDiff: number; firstX: number; firstY: number }
    | { error: string }
  >;
  scorecard: ScorecardRow[];
}

declare global {
  interface Window {
    __SHADOW_SSIM__?: ShadowGlobal;
  }
}

function toSerializable(r: DivergentRegion): SerializableRegion {
  return {
    x: Math.round(r.x),
    y: Math.round(r.y),
    width: Math.round(r.width),
    height: Math.round(r.height),
    areaPx2: r.areaPx2,
    worstSsim: Number(r.worstSsim.toFixed(4)),
    kinds: r.kinds,
    parityClass: r.parityClass,
    aaEdge: r.aaEdge,
  };
}

export function ShadowSsimSpikeScreen() {
  const pixiHostRef = useRef<HTMLDivElement | null>(null);
  const [status, setStatus] = useState('loading…');
  const [error, setError] = useState<string | null>(null);
  const [rows, setRows] = useState<ScorecardRow[]>([]);
  const [running, setRunning] = useState(false);

  useMountEffect(() => {
    const pixiHost = pixiHostRef.current;
    if (!pixiHost) return;

    const dpr = window.devicePixelRatio || 1;

    // Offscreen host + GL canvas for the forked render-core engine (never shown
    // to a user). The host carries the SAME content-box size as the PixiJS host
    // (no border) so the forked engine's ResizeObserver sizes rcCanvas to the
    // SAME device dimensions as the PixiJS renderer — both frames match.
    const rcHost = document.createElement('div');
    rcHost.style.position = 'absolute';
    rcHost.style.left = '-100000px';
    rcHost.style.top = '0';
    rcHost.style.width = `${CANVAS_W}px`;
    rcHost.style.height = `${CANVAS_H}px`;
    document.body.appendChild(rcHost);

    const rcCanvas = document.createElement('canvas');
    rcCanvas.width = Math.round(CANVAS_W * dpr);
    rcCanvas.height = Math.round(CANVAS_H * dpr);
    rcCanvas.style.width = `${CANVAS_W}px`;
    rcCanvas.style.height = `${CANVAS_H}px`;
    rcCanvas.style.touchAction = 'none';
    rcHost.appendChild(rcCanvas);

    let cancelled = false;
    let doc: WorkspaceDoc | null = null;
    let core: LoadedRenderCore | null = null;
    let pixiEngine: CanvasEngine | null = null;
    let rcEngine: RenderCoreCanvasEngine | null = null;

    // The active page/graph both engines read through their shared provider
    // (re-pointed per scene — both engines' page-switch handshakes pick it up).
    let activeGraph: SceneGraph | null = null;
    let activePageId = '';
    let viewport: ViewportState = { x: 0, y: 0, scale: 0.25 };
    const subs = new Set<() => void>();
    const fire = (): void => subs.forEach((c) => c());

    const sceneIdByPage = new Map<string, BenchSceneId>();

    const global: ShadowGlobal = { ready: false, scorecard: [] };
    window.__SHADOW_SSIM__ = global;

    /** A minimal CanvasStateProvider over the active page (shared by both engines). */
    const provider: CanvasStateProvider = {
      getScene: () => ({
        nodes: activeGraph?.getAllNodes() ?? new Map(),
        rootIds: activeGraph?.getRootIds() ?? [],
      }),
      getGraph: () => activeGraph!,
      getSelection: () => ({ selectedIds: new Set(), hoveredId: null, dropTargetFrameId: null }),
      getViewport: () => viewport,
      getActiveTool: () => ({ activeTool: 'move', activeSubTool: 'move' }),
      getTheme: () => ({
        theme: 'dark',
        dotColor: 0x444444,
        background: 0x1e1e1e,
        primaryColor: 0x7b61ff,
        selectionColor: 0x0d99ff,
        // PLAIN (no dot grid) so the dot-pattern substrate difference (PixiJS
        // draws dots as Graphics, render-core as a screen-space pass) doesn't
        // dominate the diff — the harness verifies SCENE-NODE parity, and both
        // substrates paint the same flat page color behind the content.
        backgroundPattern: 'plain',
        canvasColor: '#1e1e1e',
      }),
      getEditingPathId: () => null,
      getPages: () => doc?.getPages().map((p) => ({ id: p.id, name: p.name })) ?? [],
      getActivePageId: () => activePageId,
      getLocks: () => ({ isEscapeLocked: () => false, isEnterLocked: () => false }),
      addNode: () => {},
      removeNode: () => {},
      moveNode: () => {},
      reorderChildren: () => {},
      updateNode: () => {},
      updateComponent: () => {},
      updateCollectionItem: () => {},
      insertCollectionItem: () => {},
      removeCollectionItem: () => {},
      commit: (_label, fn) => Promise.resolve(fn(doc!.getPage(activePageId)!.sceneGraph)),
      commitEphemeral: (fn) => fn(),
      select: () => {},
      deselect: () => {},
      toggleSelect: () => {},
      clearSelection: () => {},
      setHovered: () => {},
      setDropTargetFrame: () => {},
      setViewport: (v) => {
        viewport = { ...viewport, ...v };
        fire();
      },
      setActiveTool: () => {},
      setActiveSubTool: () => {},
      setCursor: () => {},
      setActivePage: () => {},
      setCanvasBackground: () => {},
      setLock: () => {},
      clearLock: () => {},
      tryReleaseLock: () => {},
      setEditingPathId: () => {},
      getEditingState: () => ({ nodeId: null, cursorPos: 0, selectionStart: null, selectionEnd: null }),
      enterEditing: () => {},
      exitEditing: () => {},
      updateEditingCursor: () => {},
      createComponentFromSelection: () => {},
      createInstance: () => null,
      removeComponent: () => {},
      toggleAutoLayoutOnSelection: () => {},
      subscribe: (cb) => {
        subs.add(cb);
        return () => subs.delete(cb);
      },
      getVariableStore: () => null,
    };

    const nextFrame = (): Promise<void> =>
      new Promise((resolve) => requestAnimationFrame(() => resolve()));

    /**
     * Byte-equality of two captured framebuffers. Used by the capture stability
     * guard: two back-to-back read-backs of the SAME settled render-core frame must
     * be identical; a mismatch means the GL surface was still presenting a buffer
     * swap behind (a stale capture), so the row is flagged untrusted rather than
     * scored. Cheap early-out on length, then a per-byte compare.
     */
    const framesEqual = (a: Uint8ClampedArray, b: Uint8ClampedArray): boolean => {
      if (a.length !== b.length) return false;
      for (let i = 0; i < a.length; i++) {
        if (a[i] !== b[i]) return false;
      }
      return true;
    };

    // The PixiJS theme page color (0xRRGGBB) the extract must be composited over.
    const bgR = (provider.getTheme().background >> 16) & 0xff;
    const bgG = (provider.getTheme().background >> 8) & 0xff;
    const bgB = provider.getTheme().background & 0xff;

    /**
     * Composite an RGBA frame OVER the opaque page background, in place, dropping
     * alpha to 255. PixiJS's `extract.pixels(stage)` does NOT include the
     * Application's clear color (the backdrop is a renderer property, not a stage
     * child), so its background pixels are transparent — while render-core paints
     * the opaque page color everywhere. Compositing the PixiJS frame over the SAME
     * page color makes the two backdrops identical, so the SSIM measures the
     * SCENE content, not a uniform transparent-vs-opaque offset.
     */
    const compositeOverBg = (f: { data: Uint8ClampedArray; width: number; height: number }): typeof f => {
      const d = f.data;
      for (let o = 0; o < d.length; o += 4) {
        const a = d[o + 3]! / 255;
        d[o] = Math.round(d[o]! * a + bgR * (1 - a));
        d[o + 1] = Math.round(d[o + 1]! * a + bgG * (1 - a));
        d[o + 2] = Math.round(d[o + 2]! * a + bgB * (1 - a));
        d[o + 3] = 255;
      }
      return f;
    };

    /**
     * Apply a camera to BOTH engines through the shared provider, then settle both
     * to a fully-painted frame. The PixiJS engine and the forked render-core engine
     * each read `provider.getViewport()` via their own ViewportManager and push it
     * to their backend (Pixi container transform vs `set_viewport`), so driving the
     * camera identically through ONE provider keeps them in lockstep — the SAME
     * production code path the flip will run.
     *
     * DETERMINISM (9c.2): render-core's timesliced tile schedule spans many 16ms
     * frames after a big camera jump, and under Playwright's throttled rAF the old
     * "wait 90 frames" was a RACE — a capture could land mid-drain → noisy MSSIM.
     * We now drain render-core synchronously via `settleToFull()`, which drives the
     * pipeline back-to-back (no rAF dependency) until a Full frame, so the capture
     * always sits on a fully-painted framebuffer. PixiJS is render-on-demand but
     * NOT timesliced — a couple of rAF frames flush its node-sync + container
     * transform. Returns whether render-core fully drained within the cap.
     */
    const applyCameraAndRender = async (cam: CorpusCamera): Promise<boolean> => {
      viewport = { x: cam.x, y: cam.y, scale: cam.scale };
      fire();
      pixiEngine?.markDirty();
      rcEngine?.markDirty();
      // Flush PixiJS's render-on-demand loop (node-sync + container transform).
      for (let i = 0; i < 3; i++) await nextFrame();
      // Deterministically drain render-core to a Full frame BEFORE capture.
      return rcEngine?.settleToFull() ?? false;
    };

    /** Capture both frames + SSIM + attribute + classify into a scorecard row. */
    const diffOne = (
      sceneName: string,
      sceneId: string,
      cam: CorpusCamera,
      settledOnApply: boolean,
    ): ScorecardRow => {
      // The PixiJS renderer's device size is the source of truth (its content-box
      // CSS size × resolution can be a couple px shy of rcCanvas's backing store
      // because of the host div's border). Capture PixiJS FIRST to learn that size.
      const pxRaw = pixiEngine?.captureFrame() ?? null;
      const px = pxRaw ? compositeOverBg(pxRaw) : null;
      // PixiJS's `extract` left ITS WebGL context current. `sample_pixels` reads
      // off render-core's surface WITHOUT making render-core's context current, so
      // we MUST re-drive render() first — it makes render-core's GL context current
      // AND repaints — THEN read back. `settleToFull` deterministically drains to a
      // Full frame (no rAF dependency) so the read-back is always fully painted.
      // The capture is trustworthy only when BOTH the camera-step settle AND this
      // post-extract re-settle reached Full.
      // DOUBLE settle+read-back (9c.3). The FIRST `settleToFull()` drains the
      // timesliced schedule and makes render-core's GL context current, but after a
      // LARGE camera jump (the 'pan' / 'fit' rows) the surface the first
      // `sampleFrame` reads can still be ONE backbuffer-swap behind — the schedule
      // reached Full, yet the swapped buffer isn't the one read back, so the SSIM
      // lands on a stale frame even though `settled` reports true. A second
      // settle+sample reads the now-presented buffer (verified: a stale-frame region
      // re-captures pixel-identical). We keep the SECOND read-back; the capture is
      // trustworthy only when BOTH settles reached Full.
      let rc: { data: Uint8ClampedArray; width: number; height: number } | null = null;
      let settledOnCapture = false;
      // STABILITY GUARD (top-band stale-read defense). render-core's NATIVE drawing
      // of the top tile band is proven correct (packages/render-core
      // `top_band_isolation` golden_metal tests — TopLeft AND BottomLeft surfaces).
      // So a top-band SSIM≈0 here can ONLY be a web CAPTURE artifact: the read-back
      // landing one backbuffer-swap behind for the last-presented tile (the topmost
      // VisibleUncached tile is among the last the spiral schedule paints, so a
      // late swap shows up exactly as a stale TOP band). The double-settle below
      // makes render-core's GL context current + presents the painted buffer; this
      // guard then PROVES the read is non-stale by requiring two back-to-back reads
      // of the SAME settled frame to be byte-identical. If they differ, the buffer
      // was still swapping → the capture is untrusted (NOT scored as a parity
      // verdict), closing the hole where a stale top band was mis-scored as a
      // parity-class FAIL.
      let stableReadBack = false;
      if (px && core && rcEngine) {
        rcEngine.settleToFull();
        core.sampleFrame(px.width, px.height); // discard the possibly-stale read
        settledOnCapture = rcEngine.settleToFull();
        rc = core.sampleFrame(px.width, px.height);
        // Confirm the read-back is STABLE: a second read of the same settled frame
        // (no re-settle, no camera change) must be byte-identical. A mismatch means
        // the surface was still presenting a swap behind — a stale capture.
        const verify = core.sampleFrame(px.width, px.height);
        stableReadBack = rc != null && verify != null && framesEqual(rc.data, verify.data);
      }
      const settled = settledOnApply && settledOnCapture && stableReadBack;
      if (!rc || !px) {
        return {
          scene: sceneName,
          sceneId,
          camera: cam.label,
          mssim: 0,
          parityPass: false,
          parityFailures: [],
          reBaselineRegions: [],
          settled,
          note: `capture failed (rc=${!!rc} pixi=${!!px})`,
        };
      }
      const ssim = computeSsim(rc, px, { windowSize: SSIM_WINDOW });

      // Painted text extents off the LIVE PixiJS layout — a fixed text box with
      // visible overflow paints glyphs past its transform box, and the
      // attribution box must cover them (see ProjectNodeBoxesOptions.textExtent).
      const textExtent = (nodeId: string): { width: number; height: number } | null => {
        const shape = pixiEngine?.getPlugin<NodeSyncRenderer>('nodeSync')?.getShape(nodeId);
        const snap = (
          shape as { getLayoutSnapshot?: () => { layout: { inlineSize: number; blockSize: number } } | null } | undefined
        )?.getLayoutSnapshot?.();
        if (!snap) return null;
        return { width: snap.layout.inlineSize, height: snap.layout.blockSize };
      };
      // Project node AABBs into the captured device-pixel space for attribution.
      const boxes = activeGraph
        ? [
            ...projectNodeBoxes(
              activeGraph,
              {
                x: cam.x,
                y: cam.y,
                scale: cam.scale,
                dpr,
                deviceWidth: rc.width,
                deviceHeight: rc.height,
              },
              { textExtent },
            ),
            // Container LABELS are chrome (no node AABB) — without their own
            // boxes a label's glyph-rasterizer diff attributes to kinds:[] and
            // roams between re-baseline and must-fix (see projectLabelBoxes).
            ...projectLabelBoxes({
              graph: activeGraph,
              presence: presenceProvider,
              viewport: { x: cam.x, y: cam.y, scale: cam.scale },
              dpr,
              deviceWidth: rc.width,
              deviceHeight: rc.height,
            }),
          ]
        : [];
      const regions = attributeDivergence(ssim.windows, boxes, { ssimThreshold: PARITY_SSIM_GATE });
      const verdict = parityVerdict(ssim.mssim, regions, {
        mssimGate: PARITY_SSIM_GATE,
        maxRegionAreaPx2: MAX_PARITY_REGION_PX2,
      });

      const baseNote = verdict.pass
        ? verdict.reBaselineRegions.length > 0
          ? `PASS — ${verdict.reBaselineRegions.length} re-baseline region(s) for human sign-off`
          : 'PASS — pixel-parity'
        : `PARITY FAIL — ${verdict.parityFailures.length} region(s) must-fix`;
      // A non-settled capture's MSSIM is a drain artifact, not a parity signal —
      // flag it so a noisy number is never mistaken for a real divergence.
      const note = settled ? baseNote : `${baseNote} [NOT SETTLED — drain artifact, untrusted]`;

      return {
        scene: sceneName,
        sceneId,
        camera: cam.label,
        mssim: Number(ssim.mssim.toFixed(4)),
        parityPass: verdict.pass,
        parityFailures: verdict.parityFailures.map(toSerializable),
        reBaselineRegions: verdict.reBaselineRegions.map(toSerializable),
        settled,
        note,
      };
    };

    /**
     * Switch both engines to the page holding `sceneId`'s scene. Both engines
     * read the active graph through the shared provider, so re-pointing
     * `activeGraph` + firing the subscription is enough — each engine's page-switch
     * handshake (PixiJS NodeSyncRenderer full resync; render-core `bindGraph` +
     * bulk re-seed) detects the new graph reference and re-seeds itself.
     */
    const switchToScene = (pageId: string): void => {
      const page = doc?.getPage(pageId);
      if (!page) return;
      activeGraph = page.sceneGraph;
      activePageId = pageId;
      fire();
      pixiEngine?.markDirty();
      rcEngine?.markDirty();
    };

    const runScene = async (sceneId: string): Promise<ScorecardRow[]> => {
      const entry = SHADOW_CORPUS.find((e) => e.sceneId === sceneId);
      if (!entry) return [];
      const pageId = [...sceneIdByPage.entries()].find(([, id]) => id === sceneId)?.[0];
      if (!pageId) return [];
      switchToScene(pageId);
      // Let the page-switch bulk re-apply settle (PixiJS rebuilds its shapes; the
      // applyCameraAndRender drain handles render-core's reindex per camera).
      await nextFrame();
      await nextFrame();

      const out: ScorecardRow[] = [];
      for (const cam of entry.cameras) {
        const settledOnApply = await applyCameraAndRender(cam);
        const row = diffOne(entry.name, sceneId, cam, settledOnApply);
        out.push(row);
        global.scorecard.push(row);
         
        console.log(`[shadow-ssim] ${JSON.stringify(row)}`);
        setRows((prev) => [...prev, row]);
      }
      return out;
    };

    const runCorpus = async (): Promise<ScorecardRow[]> => {
      global.scorecard = [];
      setRows([]);
      const all: ScorecardRow[] = [];
      for (const entry of SHADOW_CORPUS) {
        const r = await runScene(entry.sceneId);
        all.push(...r);
      }
      // Only SETTLED rows yield a trustworthy parity verdict — an unsettled /
      // unstable capture (e.g. a stale top-band read-back) is a drain artifact, NOT
      // a real parity FAIL, so it is reported via `notSettled` and excluded here.
      const fails = all.filter((r) => r.settled && !r.parityPass).length;
      const reBaseline = all.reduce((n, r) => n + r.reBaselineRegions.length, 0);
      const notSettled = all.filter((r) => !r.settled).length;
       
      console.log(
        `[shadow-ssim] CORPUS DONE — ${all.length} captures, ${fails} parity FAIL, ${reBaseline} re-baseline region(s) for sign-off, ${notSettled} NOT settled (drain artifact)`,
      );
      return all;
    };

    void (async () => {
      try {
        const [loaded, opened] = await Promise.all([
          loadRenderCore(rcCanvas, {
            onContextRestored: (ok) => {
              if (ok) rcEngine?.reapplyAfterRestore();
            },
          }),
          WorkspaceDoc.open({ workspaceId: 'shadow-ssim-spike', workspaceName: 'shadow-ssim' }),
          bootstrapBundledFonts(),
        ]);
        if (cancelled) {
          void opened.destroy();
          loaded.teardown();
          return;
        }
        core = loaded;
        doc = opened;

        // Build each corpus scene on its own page (deterministic). The first
        // page is reused for the first scene.
        const pages = opened.getPages();
        let firstPage = pages[0];
        for (let i = 0; i < SHADOW_CORPUS.length; i++) {
          const sceneId = SHADOW_CORPUS[i]!.sceneId as BenchSceneId;
          let pageId: string;
          if (i === 0 && firstPage) {
            pageId = firstPage.id;
          } else {
            pageId = opened.addPage(`scene-${sceneId}`);
          }
          const page = opened.getPage(pageId);
          if (page && page.sceneGraph.getRootIds().length === 0) {
            await opened.atomic(sceneId, () => buildBenchScene(page.sceneGraph, sceneId));
          }
          sceneIdByPage.set(pageId, sceneId);
          if (cancelled) return;
        }
        firstPage = opened.getPages()[0];
        if (!firstPage) throw new Error('No first page.');

        activeGraph = firstPage.sceneGraph;
        activePageId = firstPage.id;

        // Mount BOTH production engines over the SAME provider — the PixiJS
        // CanvasEngine (visible, the parity REFERENCE) and the forked
        // RenderCoreCanvasEngine (offscreen). Each owns its serializer, font push,
        // page-switch handshake, viewport sink, background push, and timesliced
        // render loop — so both are driven by the IDENTICAL production code path,
        // and a divergence is a true renderer difference, not a harness artifact.
        pixiEngine = createEngine();
        await pixiEngine.init(pixiHost, provider, presenceProvider);
        if (cancelled) return;

        rcEngine = createRenderCoreEngine(loaded, rcCanvas);
        rcEngine.init(rcHost, provider, presenceProvider);

        global.runCorpus = runCorpus;
        global.runScene = runScene;
        global.debugCapture = () => {
          const lumaStats = (
            f: { data: Uint8ClampedArray; width: number; height: number } | null,
          ): { w: number; h: number; meanLuma: number; nonzero: number } | null => {
            if (!f) return null;
            let sum = 0;
            let nz = 0;
            const n = f.width * f.height;
            for (let o = 0; o < f.data.length; o += 4) {
              const l = f.data[o]! + f.data[o + 1]! + f.data[o + 2]!;
              sum += l;
              if (l > 0) nz++;
            }
            return {
              w: f.width,
              h: f.height,
              meanLuma: Number((sum / n).toFixed(1)),
              nonzero: Number((nz / n).toFixed(3)),
            };
          };
          const pxRaw = pixiEngine?.captureFrame() ?? null;
          const px = pxRaw ? compositeOverBg(pxRaw) : null;
          let rc: { data: Uint8ClampedArray; width: number; height: number } | null = null;
          if (px && core && rcEngine) {
            // Same deterministic drain as diffOne: PixiJS `extract` left ITS GL
            // context current, so re-settle render-core to a Full frame (makes its
            // context current + fully paints) before the read-back.
            rcEngine.settleToFull();
            rc = core.sampleFrame(px.width, px.height);
          }
          // Bounding box of non-background pixels — reveals WHERE each renderer's
          // content sits (misalignment shows as disjoint bboxes).
          const contentBbox = (
            f: { data: Uint8ClampedArray; width: number; height: number } | null,
          ): { minX: number; minY: number; maxX: number; maxY: number } | null => {
            if (!f) return null;
            let minX = f.width;
            let minY = f.height;
            let maxX = -1;
            let maxY = -1;
            for (let y = 0; y < f.height; y += 4) {
              for (let x = 0; x < f.width; x += 4) {
                const o = (y * f.width + x) * 4;
                // Non-background: differs from the page color (30,30,30) by >12.
                if (
                  Math.abs(f.data[o]! - 30) > 12 ||
                  Math.abs(f.data[o + 1]! - 30) > 12 ||
                  Math.abs(f.data[o + 2]! - 30) > 12
                ) {
                  if (x < minX) minX = x;
                  if (y < minY) minY = y;
                  if (x > maxX) maxX = x;
                  if (y > maxY) maxY = y;
                }
              }
            }
            return maxX < 0 ? null : { minX, minY, maxX, maxY };
          };
          const m = core?.readFrameMetrics();
          return {
            rc: lumaStats(rc),
            px: lumaStats(px),
            rcBbox: contentBbox(rc),
            pxBbox: contentBbox(px),
            metrics: m
              ? {
                  frameType: m.frameType,
                  tilesPainted: m.tilesPainted,
                  tilesPending: m.tilesPendingRemaining,
                  paintWalkNodes: m.paintWalkNodes,
                  cacheHits: m.cacheHits,
                  cacheMisses: m.cacheMisses,
                }
              : null,
          };
        };
        global.debugCaptureRaw = () => {
          // Both diffOne-path captures as PNG data URLs — for eyeballing the exact
          // buffers the SSIM verdict scored (the live canvases can't be read:
          // PixiJS has no preserveDrawingBuffer; render-core presents via swap).
          const pxRaw = pixiEngine?.captureFrame() ?? null;
          const px = pxRaw ? compositeOverBg(pxRaw) : null;
          let rc: { data: Uint8ClampedArray; width: number; height: number } | null = null;
          if (px && core && rcEngine) {
            rcEngine.settleToFull();
            core.sampleFrame(px.width, px.height);
            rcEngine.settleToFull();
            rc = core.sampleFrame(px.width, px.height);
          }
          const toUrl = (
            f: { data: Uint8ClampedArray; width: number; height: number } | null,
          ): string | null => {
            if (!f) return null;
            const c = document.createElement('canvas');
            c.width = f.width;
            c.height = f.height;
            const g = c.getContext('2d');
            if (!g) return null;
            g.putImageData(new ImageData(new Uint8ClampedArray(f.data), f.width, f.height), 0, 0);
            return c.toDataURL('image/png');
          };
          return { rc: toUrl(rc), px: toUrl(px) };
        };
        global.debugRegion = (rx, ry, rw, rh) => {
          const pxRaw = pixiEngine?.captureFrame() ?? null;
          const px = pxRaw ? compositeOverBg(pxRaw) : null;
          let rc: { data: Uint8ClampedArray; width: number; height: number } | null = null;
          if (px && core && rcEngine) {
            rcEngine.settleToFull();
            rc = core.sampleFrame(px.width, px.height);
          }
          if (!rc || !px) return { error: 'capture failed' };
          const meanRgb = (
            f: { data: Uint8ClampedArray; width: number; height: number },
            ox: number,
            oy: number,
          ): { r: number; g: number; b: number } => {
            let r = 0;
            let g = 0;
            let b = 0;
            let n = 0;
            for (let y = ry + oy; y < ry + rh + oy; y++) {
              for (let x = rx + ox; x < rx + rw + ox; x++) {
                if (x < 0 || y < 0 || x >= f.width || y >= f.height) continue;
                const o = (y * f.width + x) * 4;
                r += f.data[o]!;
                g += f.data[o + 1]!;
                b += f.data[o + 2]!;
                n++;
              }
            }
            return n ? { r: Math.round(r / n), g: Math.round(g / n), b: Math.round(b / n) } : { r: -1, g: -1, b: -1 };
          };
          // Per-pixel mean ABS luma diff for several integer shifts of render-core.
          // A coherent sub-pixel registration drift minimizes at a non-zero shift;
          // a genuine color/content bug stays high at every shift.
          const meanAbsLumaDiff = (ox: number, oy: number): number => {
            let sum = 0;
            let n = 0;
            for (let y = ry; y < ry + rh; y++) {
              for (let x = rx; x < rx + rw; x++) {
                const op = (y * px.width + x) * 4;
                const sx = x + ox;
                const sy = y + oy;
                if (sx < 0 || sy < 0 || sx >= rc.width || sy >= rc.height) continue;
                const orc = (sy * rc.width + sx) * 4;
                const lp = 0.299 * px.data[op]! + 0.587 * px.data[op + 1]! + 0.114 * px.data[op + 2]!;
                const lr = 0.299 * rc.data[orc]! + 0.587 * rc.data[orc + 1]! + 0.114 * rc.data[orc + 2]!;
                sum += Math.abs(lp - lr);
                n++;
              }
            }
            return n ? Number((sum / n).toFixed(2)) : -1;
          };
          const shifts: Record<string, number> = {};
          for (let oy = -2; oy <= 2; oy++) {
            for (let ox = -2; ox <= 2; ox++) {
              shifts[`${ox},${oy}`] = meanAbsLumaDiff(ox, oy);
            }
          }
          let best = '0,0';
          for (const k of Object.keys(shifts)) if (shifts[k]! < shifts[best]!) best = k;
          // MAX per-pixel luma diff in the region (catches a localized mismatch the
          // mean would hide) + the windowed SSIM over the cropped region (the EXACT
          // metric the scorecard uses, scoped to this region for cross-check).
          let maxAbs = 0;
          const crop = (
            f: { data: Uint8ClampedArray; width: number; height: number },
          ): { data: Uint8ClampedArray; width: number; height: number } => {
            const out = new Uint8ClampedArray(rw * rh * 4);
            for (let y = 0; y < rh; y++) {
              for (let x = 0; x < rw; x++) {
                const so = ((ry + y) * f.width + (rx + x)) * 4;
                const do2 = (y * rw + x) * 4;
                out[do2] = f.data[so]!;
                out[do2 + 1] = f.data[so + 1]!;
                out[do2 + 2] = f.data[so + 2]!;
                out[do2 + 3] = f.data[so + 3]!;
              }
            }
            return { data: out, width: rw, height: rh };
          };
          for (let y = ry; y < ry + rh; y++) {
            for (let x = rx; x < rx + rw; x++) {
              const op = (y * px.width + x) * 4;
              const orc = (y * rc.width + x) * 4;
              const lp = 0.299 * px.data[op]! + 0.587 * px.data[op + 1]! + 0.114 * px.data[op + 2]!;
              const lr = 0.299 * rc.data[orc]! + 0.587 * rc.data[orc + 1]! + 0.114 * rc.data[orc + 2]!;
              maxAbs = Math.max(maxAbs, Math.abs(lp - lr));
            }
          }
          const regionSsim = computeSsim(crop(rc), crop(px), { windowSize: SSIM_WINDOW });
          return {
            rcMeanRgb: meanRgb(rc, 0, 0),
            pxMeanRgb: meanRgb(px, 0, 0),
            lumaDiffNoShift: shifts['0,0'],
            maxAbsLumaDiff: Number(maxAbs.toFixed(2)),
            regionMssim: Number(regionSsim.mssim.toFixed(4)),
            regionWorstWindow: Number(Math.min(...regionSsim.windows.map((w) => w.ssim)).toFixed(4)),
            bestShift: best,
            lumaDiffBestShift: shifts[best],
            shifts,
          };
        };
        global.setCamera = (cam) => {
          viewport = { x: cam.x, y: cam.y, scale: cam.scale };
          fire();
          pixiEngine?.markDirty();
          rcEngine?.markDirty();
        };
        global.readMetrics = () => core?.readFrameMetrics();
        global.samplePx = (x, y) => core?.samplePixel(x, y) ?? null;
        global.debugApplyCamera = async (sceneId, cam) => {
          const pageId = [...sceneIdByPage.entries()].find(([, id]) => id === sceneId)?.[0];
          if (pageId) switchToScene(pageId);
          await nextFrame();
          await nextFrame();
          return applyCameraAndRender({ label: 'debug', ...cam });
        };
        global.selfConsistency = async (sceneId, cam) => {
          // SETTLED-vs-COLD self-consistency (audit follow-up): a settled frame
          // must equal a COLD re-render of the SAME scene at the SAME camera —
          // any difference is retained/stale tile state leaking into the settled
          // frame (the class behind Penpot's worst render-wasm regressions:
          // stale tiles, content bleed). "Cold" is forced without new core API:
          // switching to ANOTHER page and back re-seeds via BULK (page-switch
          // semantics drop every tile texture + the grid).
          const pageId = [...sceneIdByPage.entries()].find(([, id]) => id === sceneId)?.[0];
          if (!pageId) return { error: `unknown scene ${sceneId}` };
          const capture = async (): Promise<{ data: Uint8ClampedArray; width: number; height: number } | null> => {
            const settled = await applyCameraAndRender({ label: 'self-consistency', ...cam });
            if (!settled || !core || !rcEngine) return null;
            const px = pixiEngine?.captureFrame() ?? null; // device-size source for sampleFrame
            if (!px) return null;
            rcEngine.settleToFull();
            core.sampleFrame(px.width, px.height); // discard the possibly-stale read
            rcEngine.settleToFull();
            return core.sampleFrame(px.width, px.height);
          };
          switchToScene(pageId);
          await nextFrame();
          await nextFrame();
          const warm = await capture();
          // Force COLD: hop to any other page and back (BULK re-seed both ways).
          const otherId = [...sceneIdByPage.keys()].find((id) => id !== pageId);
          if (otherId) {
            switchToScene(otherId);
            await nextFrame();
            rcEngine?.settleToFull();
          }
          switchToScene(pageId);
          await nextFrame();
          await nextFrame();
          const cold = await capture();
          if (!warm || !cold) return { error: 'capture failed' };
          if (warm.width !== cold.width || warm.height !== cold.height) {
            return { error: `size mismatch ${warm.width}x${warm.height} vs ${cold.width}x${cold.height}` };
          }
          // Count meaningfully-different pixels (tolerance 2/channel absorbs
          // nothing — the two frames run the SAME rasterizer at the SAME scale,
          // so anything above rounding noise is retained-state leakage).
          let diff = 0;
          let maxD = 0;
          let firstX = -1;
          let firstY = -1;
          for (let o = 0; o < warm.data.length; o += 4) {
            const d = Math.max(
              Math.abs(warm.data[o]! - cold.data[o]!),
              Math.abs(warm.data[o + 1]! - cold.data[o + 1]!),
              Math.abs(warm.data[o + 2]! - cold.data[o + 2]!),
            );
            if (d > maxD) maxD = d;
            if (d > 2) {
              diff++;
              if (firstX < 0) {
                const idx = o / 4;
                firstX = idx % warm.width;
                firstY = Math.floor(idx / warm.width);
              }
            }
          }
          return { totalPx: warm.width * warm.height, diffPx: diff, maxChannelDiff: maxD, firstX, firstY };
        };
        global.ready = true;
        setStatus(`ready — ${SHADOW_CORPUS.length} corpus scenes seeded; click RUN CORPUS`);
      } catch (err) {
        if (cancelled) return;
        const msg = err instanceof Error ? err.message : String(err);
        setError(msg);
        setStatus('error');
         
        console.error('[shadow-ssim] init failed:', err);
      }
    })();

    return () => {
      cancelled = true;
      rcEngine?.destroy();
      pixiEngine?.destroy();
      core?.teardown();
      delete window.__SHADOW_SSIM__;
      if (doc) void doc.destroy();
      rcHost.remove();
    };
  });

  const runAll = async () => {
    if (running) return;
    setRunning(true);
    try {
      await window.__SHADOW_SSIM__?.runCorpus?.();
    } finally {
      setRunning(false);
    }
  };

  const fails = rows.filter((r) => !r.parityPass);
  const reBaselineCount = rows.reduce((n, r) => n + r.reBaselineRegions.length, 0);

  return (
    <div style={{ padding: 16, fontFamily: 'monospace', background: '#fff', minHeight: '100vh' }}>
      <h1 style={{ fontSize: 16 }}>Shadow render + SSIM dual-render harness (9c.1)</h1>
      <p style={{ fontSize: 12, color: '#555', maxWidth: 900 }}>
        PixiJS (production <b>CanvasEngine</b>, shown below) vs render-core
        (Skia/Rust, OFFSCREEN) from the SAME scene at the SAME viewport. Windowed
        SSIM diff + per-region node-kind attribution → parity-class (must match) vs
        re-baseline-class (text/blur/shadow/gradient — flagged for human sign-off).
      </p>
      <div style={{ display: 'flex', gap: 8, marginBottom: 8, fontSize: 12, flexWrap: 'wrap' }}>
        <button type="button" data-run="corpus" onClick={() => void runAll()} disabled={running || !!error}>
          {running ? 'running…' : 'RUN CORPUS'}
        </button>
        {SHADOW_CORPUS.map((e) => (
          <button
            key={e.sceneId}
            type="button"
            data-scene={e.sceneId}
            onClick={() => void window.__SHADOW_SSIM__?.runScene?.(e.sceneId)}
            disabled={running}
          >
            {e.sceneId}
          </button>
        ))}
      </div>
      <div
        ref={pixiHostRef}
        style={{ width: CANVAS_W, height: CANVAS_H, outline: '1px solid #ccc', touchAction: 'none' }}
      />
      <div style={{ marginTop: 12, fontSize: 13, color: error ? '#c00' : '#080' }}>
        status: {status}
        {error ? ` — ${error}` : ''}
      </div>
      {rows.length > 0 && (
        <>
          <div style={{ marginTop: 12, fontSize: 13 }}>
            {rows.length} captures — <b style={{ color: fails.length ? '#c00' : '#080' }}>{fails.length} parity FAIL</b>,{' '}
            {reBaselineCount} re-baseline region(s) for human sign-off
          </div>
          <table style={{ marginTop: 8, fontSize: 12, borderCollapse: 'collapse' }} data-scorecard>
            <thead>
              <tr>
                {['scene', 'camera', 'mssim', 'settled', 'parity', 'parity-fails', 're-baseline', 'note'].map((h) => (
                  <th key={h} style={{ border: '1px solid #ccc', padding: '2px 6px', textAlign: 'left' }}>
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((r, i) => (
                <tr key={`${r.sceneId}-${r.camera}-${i}`}>
                  <td style={{ border: '1px solid #ccc', padding: '2px 6px' }}>{r.scene}</td>
                  <td style={{ border: '1px solid #ccc', padding: '2px 6px' }}>{r.camera}</td>
                  <td style={{ border: '1px solid #ccc', padding: '2px 6px' }}>{r.mssim}</td>
                  <td style={{ border: '1px solid #ccc', padding: '2px 6px', color: r.settled ? '#080' : '#c00' }}>
                    {r.settled ? 'yes' : 'NO'}
                  </td>
                  <td style={{ border: '1px solid #ccc', padding: '2px 6px', color: r.parityPass ? '#080' : '#c00' }}>
                    {r.parityPass ? 'PASS' : 'FAIL'}
                  </td>
                  <td style={{ border: '1px solid #ccc', padding: '2px 6px' }}>
                    {r.parityFailures.map((f) => `${f.kinds.join('/')}@${f.areaPx2}px²`).join(', ') || '—'}
                  </td>
                  <td style={{ border: '1px solid #ccc', padding: '2px 6px' }}>
                    {r.reBaselineRegions.map((f) => f.kinds.join('/')).join(', ') || '—'}
                  </td>
                  <td style={{ border: '1px solid #ccc', padding: '2px 6px' }}>{r.note}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </>
      )}
    </div>
  );
}
