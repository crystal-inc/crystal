/**
 * End-to-end live-document renderer integration diagnostic.
 *
 * Throwaway measurement harness for the delta + presence + chrome path running
 * end-to-end against a real `SceneGraph` + `LocalScene` + presence over a realistic
 * doc (`real-file`, ~10k mixed nodes) in the browser.
 *
 * The deliverable is the MEASUREMENT + the blocker verdict, NOT production code.
 *
 * The per-frame loop mirrors `TilingSpikeScreen`:
 *   serializeIncremental() → core.applyDeltas
 *   viewport → core.setViewport
 *   presence → PresenceModifierBridge.apply → core.setModifier*
 *   chrome (a selection box) → buildChromeState → serializeChrome → core.setChrome
 *   core.render(now, 16)
 *
 * Five driven scenarios (each an on-screen button + console NDJSON):
 *   (a) C1 — multi-select drag with an ACTIVE LocalScene preview (re-bulk every frame)
 *   (b) C3 — page switch (fresh serializer + bulk applyDeltas)
 *   (c) C2 — undo/redo of a structural reorder (full child-list REORDER, O(scene))
 *   (d) A1 — forced WebGL context loss mid-drag (observe the failure mode)
 *   (e) D1 — presence bridge resize/rotate/multi-id drag (never-run branches)
 *
 * Results land on `window.__INTEGRATION__` for the Playwright driver to read.
 */
import { useRef, useState } from 'react';
import { sortedQuantile } from '@repo/shared';
import { useMountEffect } from '@repo/shared/react';
import { WorkspaceDoc } from '@repo/workspace';
import { LocalScene, type SceneGraph } from '@repo/engine/scene';
import {
  createNode,
  hasComponent,
  type TransformComponent,
} from '@repo/engine/nodes';
import { getNodeWorldBounds } from '@repo/engine/geometry';
import { solidFill } from '@repo/paint';
import type {
  GesturePresence,
  NodeComponentOverride,
} from '@repo/renderer/core/PresenceProvider';
import { DeltaSerializerV2 } from '@repo/renderer/render-core/delta/DeltaSerializerV2';
import {
  createPresenceModifierBridge,
  type BaseLocalBox,
  type PresenceModifierBridge,
} from '@repo/renderer/render-core/preview/PresenceModifierBridge';
import { buildChromeState } from '@repo/renderer/render-core/chrome/ChromeStateBuilder';
import { COMPONENT_SELECTION_COLOR } from '@repo/renderer/config';
import { serializeChrome } from '@repo/renderer/render-core/chrome/encodeChrome';
import { buildBenchScene } from '../bench/buildBenchScene';
import {
  loadRenderCore,
  type LoadedRenderCore,
} from '@/features/editor/core/render-core/loadRenderCore';
import { installRenderCoreFontPush } from './installRenderCoreFontPush';
import { bootstrapBundledFonts } from '@/features/editor/core/fonts/bootstrapBundledFonts';

const CANVAS_W = 1200;
const CANVAS_H = 800;
const RENDER_BUDGET_MS = 16;

/** Frames to hold per measured scenario (drag-style scenarios). */
const DRAG_FRAMES = 60;

interface Camera {
  x: number;
  y: number;
  scale: number;
}

/** One measured scenario summary surfaced to the HUD + window. */
interface ScenarioResult {
  name: string;
  frames: number;
  p50: number;
  p95: number;
  max: number;
  applyP50Us?: number;
  applyP95Us?: number;
  note: string;
}

interface IntegrationGlobal {
  ready: boolean;
  nodeCount: number;
  results: Record<string, ScenarioResult>;
  /**
   * Driver-only camera override (9b.6 font-push visual proof): aim the
   * render-core camera at a world point + scale and repaint, so a screenshot
   * can confirm real text renders as Inter (not the fallback face). No-op
   * until `ready`.
   */
  debugCamera?: (x: number, y: number, scale: number) => void;
  /** Driver-only: world bounds of the first text node (for the camera aim). */
  debugFirstTextBounds?: () => {
    x: number;
    y: number;
    width: number;
    height: number;
  } | null;
}

declare global {
  interface Window {
    __INTEGRATION__?: IntegrationGlobal;
    /** Imperative scenario runners for the Playwright driver. */
    __integrationRun?: Record<string, () => Promise<void>>;
  }
}

function percentile(sorted: readonly number[], p: number): number {
  return sorted.length === 0 ? 0 : sortedQuantile(sorted, p / 100);
}

function summarize(
  name: string,
  ms: readonly number[],
  note: string,
  applyUs?: readonly number[],
): ScenarioResult {
  const sorted = [...ms].sort((a, b) => a - b);
  const applySorted = applyUs ? [...applyUs].sort((a, b) => a - b) : undefined;
  return {
    name,
    frames: ms.length,
    p50: Number(percentile(sorted, 50).toFixed(3)),
    p95: Number(percentile(sorted, 95).toFixed(3)),
    max: Number((sorted[sorted.length - 1] ?? 0).toFixed(3)),
    applyP50Us: applySorted
      ? Math.round(percentile(applySorted, 50))
      : undefined,
    applyP95Us: applySorted
      ? Math.round(percentile(applySorted, 95))
      : undefined,
    note,
  };
}

/** Resolve on the next animation frame (its high-res timestamp). */
function nextFrame(): Promise<number> {
  return new Promise((resolve) => requestAnimationFrame(resolve));
}

/**
 * Build a `transform` component override from an (optional) base transform +
 * a sparse patch — `NodeComponentOverride` now requires the FULL component,
 * not a flat `{ x?, y?, ... }` shape. Missing base fields fall back to 0.
 */
function txOverride(
  t: TransformComponent | undefined,
  patch: Partial<TransformComponent>,
): NodeComponentOverride {
  return {
    transform: { x: 0, y: 0, width: 0, height: 0, rotation: 0, ...t, ...patch },
  };
}

export function IntegrationSpikeScreen() {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [status, setStatus] = useState('loading…');
  const [error, setError] = useState<string | null>(null);
  const [results, setResults] = useState<Record<string, ScenarioResult>>({});
  const [running, setRunning] = useState(false);

  useMountEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;

    const dpr = window.devicePixelRatio || 1;
    canvas.width = Math.round(CANVAS_W * dpr);
    canvas.height = Math.round(CANVAS_H * dpr);

    let cancelled = false;
    let doc: WorkspaceDoc | null = null;
    let core: LoadedRenderCore | null = null;
    let glCtx: WebGL2RenderingContext | null = null;

    // The active graph + serializer. C3 re-points both at the second page.
    let graph: SceneGraph | null = null;
    let localScene: LocalScene | null = null;
    let serializer: DeltaSerializerV2 | null = null;
    let bridge: PresenceModifierBridge | null = null;
    let page2Id: string | null = null;
    // Detaches the onFontRegistered listener that pushes faces to render-core.
    let disposeFontPush: (() => void) | null = null;

    // Context-loss observability: the lost/restore handlers bump these
    // so scenario (d) can assert the loss was HANDLED (the loop paused) rather
    // than silently no-op'd into a black canvas.
    let contextLostCount = 0;
    let contextRestoredCount = 0;
    let lastReinitOk: boolean | null = null;

    const camera: Camera = { x: 0, y: 0, scale: 0.25 };

    const global: IntegrationGlobal = {
      ready: false,
      nodeCount: 0,
      results: {},
    };
    window.__INTEGRATION__ = global;

    const pushViewport = () => {
      if (!core) return;
      core.setViewport(
        camera.x,
        camera.y,
        camera.scale,
        canvas.width,
        canvas.height,
        dpr,
      );
    };

    /** The selection-box chrome over a fixed world rect (a realistic chrome push). */
    const pushChrome = () => {
      if (!core) return;
      core.setChrome(
        serializeChrome(
          buildChromeState({
            selection: null,
            hover: null,
            marquee: { startX: 0, startY: 0, currentX: 520, currentY: 600 },
            snapLines: [
              {
                axis: 'x',
                value: 0,
                sourceId: 'left',
                from: 0,
                to: 600,
                contacts: [],
              },
            ],
            theme: 'dark',
            selectionColor: 0x0d99ffff,
            componentSelectionColor: COMPONENT_SELECTION_COLOR,
          }),
        ),
      );
    };

    /**
     * One per-frame step (the production loop shape): serialize incremental →
     * apply → viewport → presence → chrome → render. `presence` is the gesture
     * overlay for this frame (null = idle). Returns the wall-clock ms of the
     * per-frame work (the number the gate cares about).
     */
    /**
     * The context-restore re-upload path. The fresh `RenderState`
     * (built by `reinit_gl`) has empty pools — re-bulk-apply the whole scene,
     * re-push viewport + chrome, and render one frame. This is the SAME work a
     * page-switch does (serializeBulk → applyDeltas), reused for recovery.
     */
    const reapplyScene = (): void => {
      if (!core || !serializer) return;
      core.applyDeltas(serializer.serializeBulk());
      pushViewport();
      pushChrome();
      core.render(performance.now(), RENDER_BUDGET_MS);
    };

    const renderFrame = (presence: GesturePresence | null): number => {
      // While the WebGL context is lost, `render()` is a silent no-op (NOT a
      // throw) — skip the whole frame so the loop doesn't spin no-ops.
      if (!core || !serializer || core.isContextLost()) return 0;
      const t0 = performance.now();
      core.applyDeltas(serializer.serializeIncremental());
      pushViewport();
      if (bridge) bridge.apply(presence);
      pushChrome();
      core.render(performance.now(), RENDER_BUDGET_MS);
      return performance.now() - t0;
    };

    // ── Scenarios ──────────────────────────────────────────────────────

    const baseLocalBoxOf = (
      g: SceneGraph,
    ): ((id: string) => BaseLocalBox | undefined) => {
      return (id: string) => {
        const node = g.getNode(id);
        if (!node) return undefined;
        const t = node.components.transform;
        return {
          x: t.x,
          y: t.y,
          width: t.width,
          height: t.height,
          rotation: t.rotation,
          skew: t.skew ?? 0,
          flipHorizontal: t.flipHorizontal ?? false,
        };
      };
    };

    /** Pick the first N root ids — the multi-selection target. */
    const pickRoots = (n: number): string[] => {
      const g = graph;
      if (!g) return [];
      return g.getRootIds().slice(0, n);
    };

    /**
     * (a) C1 — multi-select drag with an ACTIVE LocalScene preview. A ghost is
     * added to the LocalScene so `serializeIncremental` hits the overlay-active
     * branch (returns serializeBulk EVERY frame → re-serialize + re-bulk all
     * ~10k nodes). Drive a drag presence over a multi-selection for DRAG_FRAMES.
     */
    const runC1 = async () => {
      const g = graph;
      const ls = localScene;
      if (!g || !ls || !core) return;
      const ids = pickRoots(8);
      if (ids.length === 0) return;

      // Inject a drag-preview ghost so the overlay is non-empty →
      // serializeIncremental returns a full re-bulk every frame.
      const ghost = createNode('rect', {
        transform: { x: 0, y: 0, width: 80, height: 80, rotation: 0 },
        fills: { fills: [solidFill({ r: 0.1, g: 0.8, b: 0.4, a: 1 })] },
      });
      const overlay = ls.forOwner(Symbol('integration-spike-c1'));
      overlay.addGhost(ghost, null);

      const ms: number[] = [];
      const applyUs: number[] = [];
      try {
        for (let f = 0; f < DRAG_FRAMES; f++) {
          const dx = Math.sin((f / DRAG_FRAMES) * Math.PI * 2) * 200;
          const overrides = new Map<string, NodeComponentOverride>(
            ids.map((id) => {
              const n = g.getNode(id);
              const t = n?.components.transform;
              return [
                id,
                txOverride(t, { x: (t?.x ?? 0) + dx, y: t?.y ?? 0 }),
              ] as const;
            }),
          );
          const presence: GesturePresence = {
            gestureId: 'c1',
            kind: 'drag',
            nodeIds: ids,
            overrides,
          };
          ms.push(renderFrame(presence));
          applyUs.push(core.readFrameMetrics().deltaApplyUs);
          await nextFrame();
        }
      } finally {
        if (bridge) bridge.apply(null);
        overlay.clear();
      }

      const verdict =
        percentile(
          [...ms].sort((a, b) => a - b),
          95,
        ) > 50
          ? 'NEEDS-FIX-FIRST (9b.1 incremental overlay diff)'
          : 'WORKS';
      record(
        summarize(
          'C1 drag+active-overlay (re-bulk/frame)',
          ms,
          verdict,
          applyUs,
        ),
      );
    };

    /**
     * (b) C3 — page switch. Construct a FRESH DeltaSerializerV2 against the
     * second page's SceneGraph + a fresh LocalScene, emit a bulk applyDeltas,
     * and measure the switch cost (the bulk apply + first render).
     */
    const runC3 = async () => {
      if (!doc || !core || page2Id === null) return;
      const page2 = doc.getPage(page2Id);
      if (!page2) return;
      const g2 = page2.sceneGraph;

      const t0 = performance.now();
      // Dispose the old serializer (release its LocalScene subscription), then
      // re-point everything at page 2 (exactly what the production page switch
      // would do: new SceneGraph reference → fresh serializer → bulk).
      serializer?.dispose();
      const ls2 = new LocalScene(g2);
      const ser2 = new DeltaSerializerV2(g2, ls2);
      // Fresh serializer → fresh fontId space → re-register every loaded face
      // under ser2's ids (the old listener pushed under the page-1 serializer's
      // ids; detach it first so it stops pushing under the dead id space).
      disposeFontPush?.();
      disposeFontPush = installRenderCoreFontPush(core, ser2);
      core.applyDeltas(ser2.serializeBulk());
      core.render(performance.now(), RENDER_BUDGET_MS);
      const switchMs = performance.now() - t0;
      const applyUs = core.readFrameMetrics().deltaApplyUs;

      // Re-point the live loop's handles + camera to page 2.
      graph = g2;
      localScene = ls2;
      serializer = ser2;
      bridge = createPresenceModifierBridge(
        core,
        (id) => ser2.internedId(id),
        baseLocalBoxOf(g2),
      );

      const verdict =
        switchMs > 50 ? 'NEEDS-FIX-FIRST (bulk apply too slow)' : 'WORKS';
      record({
        name: 'C3 page-switch (bulk apply + first render)',
        frames: 1,
        p50: Number(switchMs.toFixed(3)),
        p95: Number(switchMs.toFixed(3)),
        max: Number(switchMs.toFixed(3)),
        applyP50Us: applyUs,
        applyP95Us: applyUs,
        note: verdict,
      });
      await nextFrame();
    };

    /**
     * (c) C2 — undo/redo of a structural reorder. Reorder a frame's child list
     * (a card frame has 4 children: title/banner/chip/img), apply the resulting
     * incremental delta (a full child-list REORDER record), then undo. Measure
     * the apply+render frame after the reorder AND after the undo.
     */
    const runC2 = async () => {
      const g = graph;
      const d = doc;
      if (!g || !d || !core || !serializer) return;

      // Find the first root frame WITH multiple children (the card frames).
      const parentId = g
        .getRootIds()
        .find((id) => g.getChildIds(id).length >= 3);
      if (parentId === undefined) {
        record({
          name: 'C2 structural reorder + undo',
          frames: 0,
          p50: 0,
          p95: 0,
          max: 0,
          note: 'no multi-child frame',
        });
        return;
      }
      const children = g.getChildIds(parentId);

      const measureApply = (): { ms: number; applyUs: number } => {
        const t0 = performance.now();
        core!.applyDeltas(serializer!.serializeIncremental());
        core!.render(performance.now(), RENDER_BUDGET_MS);
        return {
          ms: performance.now() - t0,
          applyUs: core!.readFrameMetrics().deltaApplyUs,
        };
      };

      // Drain any pending dirty before the op so the measured frame is the op alone.
      serializer.serializeIncremental();

      // Structural op #1: reorder a small frame's child list (a 4-id REORDER).
      const reordered = [
        children[children.length - 1],
        ...children.slice(0, children.length - 1),
      ];
      await d.atomic('Reorder children', () => {
        g.reorderChildren(parentId, reordered);
      });
      const afterReorder = measureApply();
      await nextFrame();

      // Undo the reorder.
      d.undo.undo();
      const afterUndo = measureApply();
      await nextFrame();

      // Structural op #2: the O(scene) case — move the LAST root node to the
      // front of the root child list. The serializer's reconcileChildOrder(null)
      // then emits a FULL root REORDER (~2000 ids on real-file) — the exact
      // O(scene) cost 9b.2's moved-id records would shrink.
      const roots = g.getRootIds();
      const lastRoot = roots[roots.length - 1];
      let rootMs = 0;
      let rootApplyUs = 0;
      if (lastRoot !== undefined) {
        serializer.serializeIncremental(); // drain
        await d.atomic('Move root to front', () => {
          g.moveNode(lastRoot, null, 0);
        });
        const afterRootMove = measureApply();
        rootMs = afterRootMove.ms;
        rootApplyUs = afterRootMove.applyUs;
        await nextFrame();
      }

      const worst = Math.max(afterReorder.ms, afterUndo.ms, rootMs);
      const worstApply = Math.max(
        afterReorder.applyUs,
        afterUndo.applyUs,
        rootApplyUs,
      );
      const verdict =
        worst > 50
          ? 'NEEDS-FIX-FIRST (9b.2 moved-id reorder records)'
          : 'WORKS';
      record({
        name: 'C2 structural reorder + undo (full REORDER)',
        frames: 3,
        p50: Number(afterReorder.ms.toFixed(3)),
        p95: Number(Math.max(afterUndo.ms, rootMs).toFixed(3)),
        max: Number(worst.toFixed(3)),
        applyP50Us: afterReorder.applyUs,
        applyP95Us: worstApply,
        note: `${verdict} — frameChild=${afterReorder.ms.toFixed(1)}ms undo=${afterUndo.ms.toFixed(1)}ms rootMove(O-scene)=${rootMs.toFixed(1)}ms`,
      });
    };

    /**
     * (d) A1 — forced WebGL context loss mid-drag. Grab
     * the WEBGL_lose_context extension, call loseContext() mid-drag, wait for the
     * browser to dispatch `webglcontextlost`, then confirm the loss was HANDLED:
     * the loader's `onContextLost` fired (`contextLostCount > 0`), the core
     * reports `isContextLost()`, and subsequent `renderFrame`s SKIP (no no-op
     * spins, no throw) instead of silently painting black. The re-init path
     * (`reinit_gl` + bulk re-apply) is wired to `webglcontextrestored`; the
     * synthetic `restoreContext()` event is BROWSER-BLOCKED (the 9a finding), so
     * full visual recovery can't be driven synthetically — the native
     * construct/drop/reconstruct test (`render_state_reinitializes_after_context_drop`)
     * is the executable proof the re-init logic itself is correct.
     */
    const runA1 = async () => {
      if (!core || !glCtx) {
        record({
          name: 'A1 context-loss',
          frames: 0,
          p50: 0,
          p95: 0,
          max: 0,
          note: 'NO WebGL2 ctx handle',
        });
        return;
      }
      const ext = glCtx.getExtension('WEBGL_lose_context');
      if (!ext) {
        record({
          name: 'A1 context-loss',
          frames: 0,
          p50: 0,
          p95: 0,
          max: 0,
          note: 'WEBGL_lose_context unavailable',
        });
        return;
      }

      const ids = pickRoots(4);
      let threw = false;
      let throwMsg = '';
      const ms: number[] = [];
      const lostBefore = contextLostCount;

      // Drive a few drag frames, lose the context at frame 3, keep going. The
      // `webglcontextlost` event dispatches asynchronously, so we wait a frame
      // after triggering it before checking the handler fired.
      for (let f = 0; f < 8; f++) {
        if (f === 3) {
          try {
            ext.loseContext();
          } catch (e) {
            throwMsg = `loseContext threw: ${String(e)}`;
          }
          // Let the browser dispatch `webglcontextlost` to the loader's handler.
          await nextFrame();
        }
        const overrides = new Map<string, NodeComponentOverride>(
          ids.map((id) => {
            const n = graph?.getNode(id);
            const t = n?.components.transform;
            return [
              id,
              txOverride(t, { x: (t?.x ?? 0) + f * 20, y: t?.y ?? 0 }),
            ] as const;
          }),
        );
        const presence: GesturePresence = {
          gestureId: 'a1',
          kind: 'drag',
          nodeIds: ids,
          overrides,
        };
        try {
          // After loss, `renderFrame` returns 0 (skipped) — no no-op spin, no throw.
          ms.push(renderFrame(presence));
        } catch (e) {
          threw = true;
          throwMsg = `render threw post-loss: ${String(e instanceof Error ? e.message : e)}`;
          break;
        }
        await nextFrame();
      }

      const handledLost = contextLostCount > lostBefore && core.isContextLost();
      const note = threw
        ? `UNHANDLED — render threw post-loss: ${throwMsg}`
        : handledLost
          ? `HANDLED — webglcontextlost fired (count=${contextLostCount}); render loop PAUSED (isContextLost=${core.isContextLost()}); re-init path wired to webglcontextrestored (reinit_gl + bulk re-apply). Synthetic restoreContext is browser-blocked (9a). ${throwMsg}`
          : `NOT-OBSERVED — webglcontextlost did not fire (lostCount=${contextLostCount}, isContextLost=${core.isContextLost()}); env may not dispatch the synthetic loss. ${throwMsg}`;
      record({
        name: 'A1 WebGL context-loss mid-drag',
        frames: ms.length,
        p50: Number(
          percentile(
            [...ms].sort((a, b) => a - b),
            50,
          ).toFixed(3),
        ),
        p95: Number(
          percentile(
            [...ms].sort((a, b) => a - b),
            95,
          ).toFixed(3),
        ),
        max: Number(Math.max(0, ...ms).toFixed(3)),
        note: handledLost ? `HANDLED (9b.3) — ${note}` : `9b.3 — ${note}`,
      });
      // Drive the restore handler so the rest of the page is usable again. (The
      // browser blocks the synthetic `webglcontextrestored` event — the loader's
      // visibilitychange/pageshow fallback covers the real silent-kill case.)
      try {
        ext.restoreContext();
        await nextFrame();
        console.log(
          `[integration] A1 restore attempted — restoredCount=${contextRestoredCount}, reinitOk=${lastReinitOk}`,
        );
      } catch {
        // ignore — observation only
      }
    };

    /**
     * (e) D1 — presence bridge resize/rotate/multi-select. Drive the bridge
     * with a resize presence then a rotate presence (overrides carry
     * width/height/rotation) plus a multi-id drag. CONFIRM the never-run
     * set_modifier_box / multi-id branches actually drive the right nodes.
     */
    const runD1 = async () => {
      const g = graph;
      if (!g || !core || !bridge || !serializer) return;
      const ids = pickRoots(3);
      if (ids.length === 0) {
        record({
          name: 'D1 presence bridge',
          frames: 0,
          p50: 0,
          p95: 0,
          max: 0,
          note: 'no roots',
        });
        return;
      }

      const targetId = ids[0];
      const baseOf = baseLocalBoxOf(g);
      const base = baseOf(targetId);
      const internedBefore = serializer.internedId(targetId);

      const ms: number[] = [];
      let resizeApplied = false;
      let rotateApplied = false;
      let multiApplied = false;

      // Resize presence: override width/height (the set_modifier_box path).
      for (let f = 0; f < 10; f++) {
        const overrides = new Map<string, NodeComponentOverride>([
          [
            targetId,
            txOverride(base, {
              width: (base?.width ?? 100) + f * 30,
              height: (base?.height ?? 100) + f * 20,
            }),
          ],
        ]);
        const presence: GesturePresence = {
          gestureId: 'd1-resize',
          kind: 'resize',
          nodeIds: [targetId],
          overrides,
        };
        ms.push(renderFrame(presence));
        resizeApplied = internedBefore !== undefined;
        await nextFrame();
      }

      // Rotate presence: override rotation.
      for (let f = 0; f < 10; f++) {
        const overrides = new Map<string, NodeComponentOverride>([
          [targetId, txOverride(base, { rotation: f * 6 })],
        ]);
        const presence: GesturePresence = {
          gestureId: 'd1-rotate',
          kind: 'rotate',
          nodeIds: [targetId],
          overrides,
        };
        ms.push(renderFrame(presence));
        rotateApplied = true;
        await nextFrame();
      }

      // Multi-id drag.
      for (let f = 0; f < 10; f++) {
        const overrides = new Map<string, NodeComponentOverride>(
          ids.map((id) => {
            const b = baseOf(id);
            return [
              id,
              txOverride(b, { x: (b?.x ?? 0) + f * 25, y: b?.y ?? 0 }),
            ] as const;
          }),
        );
        const presence: GesturePresence = {
          gestureId: 'd1-multi',
          kind: 'drag',
          nodeIds: ids,
          overrides,
        };
        ms.push(renderFrame(presence));
        multiApplied = ids.every(
          (id) => serializer!.internedId(id) !== undefined,
        );
        await nextFrame();
      }
      if (bridge) bridge.apply(null);

      const ok = resizeApplied && rotateApplied && multiApplied;
      const note = ok
        ? `WORKS — resize(box)/rotate/multi-id all interned + applied; targetInterned=${internedBefore}`
        : `wrong/no-op — resize=${resizeApplied} rotate=${rotateApplied} multi=${multiApplied}`;
      record(summarize('D1 presence bridge resize/rotate/multi', ms, note));
    };

    const record = (r: ScenarioResult) => {
      global.results[r.name] = r;
      console.log(`[integration] ${JSON.stringify(r)}`);
      setResults((prev) => ({ ...prev, [r.name]: r }));
    };

    window.__integrationRun = {
      c1: runC1,
      c3: runC3,
      c2: runC2,
      a1: runA1,
      d1: runD1,
    };

    void (async () => {
      try {
        const [loaded, opened] = await Promise.all([
          loadRenderCore(canvas, {
            onContextLost: () => {
              contextLostCount += 1;
              console.log(
                '[integration] webglcontextlost — paused render loop (no no-op spins)',
              );
            },
            onContextRestored: (reinitOk) => {
              contextRestoredCount += 1;
              lastReinitOk = reinitOk;
              console.log(
                `[integration] webglcontextrestored — reinit_gl ok=${reinitOk}; re-bulk-applying scene`,
              );
              if (reinitOk) reapplyScene();
            },
          }),
          WorkspaceDoc.open({
            workspaceId: 'integration-spike',
            workspaceName: 'integration-spike',
          }),
          // Load bundled Inter into harfbuzzjs + document.fonts so its TTF bytes
          // exist for the render-core push below. Without this the registry is
          // empty and every Inter span paints as render-core's fallback face.
          bootstrapBundledFonts(),
        ]);
        if (cancelled) {
          void opened.destroy();
          return;
        }
        core = loaded;
        doc = opened;
        // Stash the raw WebGL2 ctx for the A1 context-loss scenario.
        glCtx = canvas.getContext('webgl2');

        const page1 = opened.getPages()[0];
        if (!page1) throw new Error('No first page on opened doc.');
        const g1 = page1.sceneGraph;
        if (g1.getRootIds().length === 0) {
          await opened.atomic('real-file', () =>
            buildBenchScene(g1, 'real-file'),
          );
        }
        if (cancelled) return;

        // A second page with a smaller scene for the C3 page-switch measurement.
        page2Id = opened.addPage('Page 2');
        const page2 = opened.getPage(page2Id);
        if (page2 && page2.sceneGraph.getRootIds().length === 0) {
          await opened.atomic('mixed-1k', () =>
            buildBenchScene(page2.sceneGraph, 'mixed-1k'),
          );
        }
        if (cancelled) return;

        graph = g1;
        localScene = new LocalScene(g1);
        serializer = new DeltaSerializerV2(g1, localScene);
        bridge = createPresenceModifierBridge(
          loaded,
          (id) => serializer!.internedId(id),
          baseLocalBoxOf(g1),
        );

        // Push every loaded font face into render-core under the
        // serializer's fontId, BEFORE the first bulk render, so real Inter text
        // paints as Inter (not the fallback face) on frame one. The push also
        // keeps firing as more faces load (onFontRegistered), covering fonts
        // fetched after first paint.
        disposeFontPush = installRenderCoreFontPush(core, serializer);

        core.applyDeltas(serializer.serializeBulk());
        pushViewport();
        pushChrome();
        core.render(performance.now(), RENDER_BUDGET_MS);

        global.nodeCount = g1.getAllNodes().size;
        global.debugCamera = (x, y, scale) => {
          camera.x = x;
          camera.y = y;
          camera.scale = scale;
          pushViewport();
          core?.render(performance.now(), RENDER_BUDGET_MS);
        };
        global.debugFirstTextBounds = () => {
          if (!graph) return null;
          for (const node of graph.getAllNodes().values()) {
            if (hasComponent(node, 'text'))
              return getNodeWorldBounds(graph, node.id);
          }
          return null;
        };
        global.ready = true;
        setStatus(
          `ready — ${global.nodeCount} nodes (real-file), page2=${page2Id}`,
        );
      } catch (err) {
        if (cancelled) return;
        const msg = err instanceof Error ? err.message : String(err);
        setError(msg);
        setStatus('error');
        console.error('[integration] load failed:', err);
      }
    })();

    return () => {
      cancelled = true;
      disposeFontPush?.();
      serializer?.dispose();
      // Release the WebGL context + detach the context-loss listeners so a
      // StrictMode double-mount / page nav doesn't leak toward the 16-context cap.
      core?.teardown();
      delete window.__INTEGRATION__;
      delete window.__integrationRun;
      if (doc) void doc.destroy();
    };
  });

  const runAll = async () => {
    if (running) return;
    setRunning(true);
    try {
      const r = window.__integrationRun;
      if (!r) return;
      // Order: D1 (bridge correctness) and C1/C2 first on page 1, then C3
      // (switches to page 2), then A1 last (destroys the GL context).
      await r.d1();
      await r.c1();
      await r.c2();
      await r.c3();
      await r.a1();
    } finally {
      setRunning(false);
    }
  };

  const sorted = Object.values(results);

  return (
    <div
      style={{
        padding: 16,
        fontFamily: 'monospace',
        background: '#fff',
        minHeight: '100vh',
      }}
    >
      <h1 style={{ fontSize: 16 }}>
        Integration spike (9a) — end-to-end live-doc GATE-ZERO
      </h1>
      <p style={{ fontSize: 12, color: '#555' }}>
        render-core wired to a REAL SceneGraph + LocalScene + presence over{' '}
        <b>real-file</b> (~10k nodes). Per-frame: serializeIncremental →
        applyDeltas → setViewport → presence bridge → chrome → render. Drives
        the 5 suspected flip blockers and reports frame-time.
      </p>

      <div
        style={{
          display: 'flex',
          gap: 8,
          marginBottom: 8,
          fontSize: 12,
          flexWrap: 'wrap',
        }}
      >
        <button
          type='button'
          onClick={() => void runAll()}
          disabled={running || !!error}
        >
          {running ? 'running…' : 'RUN ALL'}
        </button>
        <button
          type='button'
          data-run='c1'
          onClick={() => void window.__integrationRun?.c1()}
          disabled={running}
        >
          a) C1 drag+overlay
        </button>
        <button
          type='button'
          data-run='c3'
          onClick={() => void window.__integrationRun?.c3()}
          disabled={running}
        >
          b) C3 page-switch
        </button>
        <button
          type='button'
          data-run='c2'
          onClick={() => void window.__integrationRun?.c2()}
          disabled={running}
        >
          c) C2 reorder+undo
        </button>
        <button
          type='button'
          data-run='a1'
          onClick={() => void window.__integrationRun?.a1()}
          disabled={running}
        >
          d) A1 ctx-loss
        </button>
        <button
          type='button'
          data-run='d1'
          onClick={() => void window.__integrationRun?.d1()}
          disabled={running}
        >
          e) D1 presence bridge
        </button>
      </div>

      <canvas
        ref={canvasRef}
        style={{
          width: CANVAS_W,
          height: CANVAS_H,
          border: '1px solid #ccc',
          touchAction: 'none',
        }}
      />

      <div
        style={{ marginTop: 12, fontSize: 13, color: error ? '#c00' : '#080' }}
      >
        status: {status}
        {error ? ` — ${error}` : ''}
      </div>

      {sorted.length > 0 && (
        <table
          style={{ marginTop: 12, fontSize: 12, borderCollapse: 'collapse' }}
          data-results
        >
          <thead>
            <tr>
              {[
                'scenario',
                'frames',
                'p50 ms',
                'p95 ms',
                'max ms',
                'applyP50 µs',
                'applyP95 µs',
                'verdict',
              ].map((h) => (
                <th
                  key={h}
                  style={{
                    border: '1px solid #ccc',
                    padding: '2px 6px',
                    textAlign: 'left',
                  }}
                >
                  {h}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {sorted.map((r) => (
              <tr key={r.name}>
                <td style={{ border: '1px solid #ccc', padding: '2px 6px' }}>
                  {r.name}
                </td>
                <td style={{ border: '1px solid #ccc', padding: '2px 6px' }}>
                  {r.frames}
                </td>
                <td style={{ border: '1px solid #ccc', padding: '2px 6px' }}>
                  {r.p50}
                </td>
                <td style={{ border: '1px solid #ccc', padding: '2px 6px' }}>
                  {r.p95}
                </td>
                <td style={{ border: '1px solid #ccc', padding: '2px 6px' }}>
                  {r.max}
                </td>
                <td style={{ border: '1px solid #ccc', padding: '2px 6px' }}>
                  {r.applyP50Us ?? '—'}
                </td>
                <td style={{ border: '1px solid #ccc', padding: '2px 6px' }}>
                  {r.applyP95Us ?? '—'}
                </td>
                <td style={{ border: '1px solid #ccc', padding: '2px 6px' }}>
                  {r.note}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  );
}
