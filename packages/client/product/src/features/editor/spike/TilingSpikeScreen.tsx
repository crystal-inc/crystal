/**
 * `/spike-tiling/:sceneId` tiling-renderer diagnostic screen.
 *
 * Dev-only screen that drives the Rust/WASM tiling renderer (`@repo/render-core`)
 * on a bench scene for visual inspection:
 *   - load wasm + JS-create the WebGL2 (stencil) context + `init_gl`,
 *   - bulk-load the scene through `DeltaSerializerV2.serializeBulk()` → `apply_deltas`,
 *   - a rAF render loop with an 8ms budget (re-arm on Partial frames),
 *   - manual camera (wheel zoom / right-drag pan) + node drag via `set_modifier`,
 *   - a HUD RUN button mirroring BenchScreen's idle/pan/zoom/drag scenarios that
 *     populates `window.__TILING_RESULT__`.
 *
 * THIS is the BASIC-FUNCTION proof (does it draw + does pan/zoom/drag drive it).
 * The full 3-rep measurement run is a SEPARATE later step.
 *
 * Minimal by design: inline styles, no production wiring (like BenchScreen).
 */
import { useRef, useState } from 'react';
import { useMountEffect } from '@repo/shared/react';
import { WorkspaceDoc } from '@repo/workspace';
import { LocalScene, type SceneGraph } from '@repo/engine/scene';
import { DeltaSerializerV2 } from '@repo/renderer/render-core/delta/DeltaSerializerV2';
import type { FrameMetricsSnapshot } from '@repo/renderer/render-core/readback/FrameMetricsSnapshot';
import {
  loadRenderCore,
  type LoadedRenderCore,
} from '@/features/editor/core/render-core/loadRenderCore';
import {
  FrameSampler,
  summarizeFrames,
  type BenchResult,
  type FrameSummary,
} from '../bench/metrics';
import {
  BENCH_SCENES,
  buildBenchScene,
  type BenchSceneId,
} from '../bench/buildBenchScene';
import { panPosition, zoomScale } from '../bench/scenarios';

const CANVAS_W = 1200;
const CANVAS_H = 800;
const RENDER_BUDGET_MS = 8;

const IDLE_MS = 5_000;
const PAN_MS = 10_000;
const ZOOM_MS = 10_000;
const DRAG_MS = 5_000;

/**
 * One bench-script camera phase, mirroring `examples/bench.rs`'s `CAMERA_SCRIPT`
 * so the wasm per-frame numbers are diffable against the native NDJSON. Each
 * phase holds `holdFrames` frames; `panStepX` / `scaleMul` advance the within-
 * phase sweep per held frame (same semantics as the native keyframe).
 */
interface BenchPhase {
  phase: string;
  scale: number;
  holdFrames: number;
  panStepX: number;
  scaleMul: number;
}

/**
 * THE bench-script phases, byte-for-byte mirroring the native `CAMERA_SCRIPT`:
 * cold-idle → warm-idle → pan-sweep → zoom-sweep (0.85^60 ≈ 5e-5 crosses ≥6
 * ladder bands) → zoom-settle (pinned low so the band differs from the baked
 * one) → drag. Run over the currently-loaded scene, collecting one
 * `readFrameMetrics()` per frame for a console NDJSON dump.
 */
const BENCH_SCRIPT: readonly BenchPhase[] = [
  { phase: 'cold-idle', scale: 1.0, holdFrames: 1, panStepX: 0, scaleMul: 1.0 },
  {
    phase: 'warm-idle',
    scale: 1.0,
    holdFrames: 30,
    panStepX: 0,
    scaleMul: 1.0,
  },
  { phase: 'pan', scale: 1.0, holdFrames: 60, panStepX: 24.0, scaleMul: 1.0 },
  { phase: 'zoom', scale: 1.0, holdFrames: 60, panStepX: 0, scaleMul: 0.85 },
  { phase: 'settle', scale: 0.05, holdFrames: 10, panStepX: 0, scaleMul: 1.0 },
  { phase: 'drag', scale: 0.05, holdFrames: 30, panStepX: 0, scaleMul: 1.0 },
];

/** One collected bench-script row: the phase tag + frame timing + the snapshot. */
interface BenchMetricsRow extends FrameMetricsSnapshot {
  phase: string;
  frame: number;
  ms: number;
}

function isBenchSceneId(id: string): id is BenchSceneId {
  return id in BENCH_SCENES;
}

/** Resolve on the next animation frame (its high-res timestamp). */
function nextFrame(): Promise<number> {
  return new Promise((resolve) => requestAnimationFrame(resolve));
}

/** Mutable camera state shared between the render loop, input, and HUD scenarios. */
interface Camera {
  x: number;
  y: number;
  scale: number;
}

/**
 * Dump the collected bench-script rows to the console: one NDJSON object per
 * frame (the SAME field names as `examples/bench.rs`'s `emit_frame_line`, so the
 * wasm + native streams are diffable), a CSV block, and a per-phase `ms` summary
 * line via {@link summarizeFrames}. Also stashes the rows on `window` for a
 * Playwright/manual grab.
 */
function dumpBenchRows(scene: string, rows: readonly BenchMetricsRow[]): void {
  const ndjson = rows
    .map((r) =>
      JSON.stringify({
        scene,
        frame: r.frame,
        phase: r.phase,
        ms: Number(r.ms.toFixed(3)),
        ft: r.frameType,
        painted: r.tilesPainted,
        hits: r.cacheHits,
        misses: r.cacheMisses,
        reraster: r.tilesRerastered,
        evict: r.evictions,
        walk_nodes: r.paintWalkNodes,
        save_layers: r.saveLayers,
        effect_rebakes: r.effectRebakes,
        instance_rebakes: r.instanceRebakes,
        image_decodes: r.imageDecodes,
        image_uploads: r.imageUploads,
        reindex: r.reindexActive,
        pending: r.tilesPendingRemaining,
        vram_bytes: r.vramResourceBytes,
        vram_purgeable: r.vramPurgeableBytes,
        vram_count: r.vramResourceCount,
        tile_est: r.vramTileEst,
        inst_est: r.vramInstanceEst,
        img_est: r.vramImageEst,
        text_residual: r.vramTextAtlasResidual,
      }),
    )
    .join('\n');

  const csvHeader =
    'scene,frame,phase,ms,ft,painted,hits,misses,reraster,evict,walk_nodes,save_layers,effect_rebakes,instance_rebakes,image_decodes,image_uploads,reindex,pending,vram_bytes,vram_purgeable,vram_count,tile_est,inst_est,img_est,text_residual';
  const csvBody = rows
    .map((r) =>
      [
        scene,
        r.frame,
        r.phase,
        r.ms.toFixed(3),
        r.frameType,
        r.tilesPainted,
        r.cacheHits,
        r.cacheMisses,
        r.tilesRerastered,
        r.evictions,
        r.paintWalkNodes,
        r.saveLayers,
        r.effectRebakes,
        r.instanceRebakes,
        r.imageDecodes,
        r.imageUploads,
        r.reindexActive,
        r.tilesPendingRemaining,
        r.vramResourceBytes,
        r.vramPurgeableBytes,
        r.vramResourceCount,
        r.vramTileEst,
        r.vramInstanceEst,
        r.vramImageEst,
        r.vramTextAtlasResidual,
      ].join(','),
    )
    .join('\n');

  // Per-phase frame-time summary (reuse the bench's percentile helper).
  const phases = [...new Set(rows.map((r) => r.phase))];
  const summary = phases.map((phase) => {
    const ms = rows.filter((r) => r.phase === phase).map((r) => r.ms);
    return { phase, ...summarizeFrames(ms) };
  });

  console.log(`[spike-tiling bench] ${scene} — ${rows.length} frames, NDJSON:`);
  console.log(ndjson);
  console.log(`[spike-tiling bench] ${scene} — CSV:`);
  console.log(`${csvHeader}\n${csvBody}`);
  console.table(summary);
  (
    window as unknown as { __TILING_METRICS__?: BenchMetricsRow[] }
  ).__TILING_METRICS__ = [...rows];
}

export function TilingSpikeScreen({ sceneId }: { sceneId: string }) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [status, setStatus] = useState('loading…');
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<BenchResult | null>(null);
  const [running, setRunning] = useState(false);
  // Live per-frame metrics from the last rendered frame (8a.3) — surfaced in the
  // HUD so the wasm path's painted/hits/walk/vram numbers are eyeballable.
  const [metrics, setMetrics] = useState<FrameMetricsSnapshot | null>(null);

  // Imperative handles populated once the wasm + scene are ready. Held in refs
  // so the HUD RUN handler (a closure that survives renders) can reach them.
  const coreRef = useRef<LoadedRenderCore | null>(null);
  const cameraRef = useRef<Camera>({ x: 0, y: 0, scale: 1 });
  const serializerRef = useRef<DeltaSerializerV2 | null>(null);
  const graphRef = useRef<SceneGraph | null>(null);
  const docRef = useRef<WorkspaceDoc | null>(null);
  // Set true whenever something invalidated (camera change, modifier set,
  // delta applied) — consumed by the render-on-demand loop each frame.
  const dirtyRef = useRef(true);
  // Wake-the-loop entry point, assigned by the mount effect. Interaction and
  // scenario code mutate state then call this — they NEVER call core.render
  // themselves; the mount loop owns the single render per displayed frame.
  const invalidateRef = useRef<() => void>(() => {});

  useMountEffect(() => {
    if (!isBenchSceneId(sceneId)) {
      setError(
        `Unknown bench scene "${sceneId}". Known: ${Object.keys(BENCH_SCENES).join(', ')}`,
      );
      return;
    }

    const canvas = canvasRef.current;
    if (!canvas) return;

    // Explicit pixel-buffer size must match what we pass to init_gl.
    canvas.width = CANVAS_W;
    canvas.height = CANVAS_H;

    let cancelled = false;
    let rafId = 0;
    let doc: WorkspaceDoc | null = null;

    // ── Input state (manual camera + node drag) ───────────────────────
    type PanDrag = {
      startX: number;
      startY: number;
      camX: number;
      camY: number;
    };
    type NodeDrag = {
      internedId: number;
      nodeId: string;
      startX: number;
      startY: number;
    };
    let panDrag: PanDrag | null = null;
    let nodeDrag: NodeDrag | null = null;

    // ── Render-on-demand driver ────────────────────────────────────────
    // Exactly ONE `core.render` per displayed frame. The loop re-arms only
    // when the previous frame was timesliced (Partial = 1) or something
    // invalidated during the render; otherwise it sleeps until `invalidate()`
    // wakes it. `rafId === 0` means asleep (no rAF armed).
    let firstFrameLogged = false;
    const tick = () => {
      rafId = 0;
      if (cancelled) return;
      const core = coreRef.current;
      if (!core) return;
      dirtyRef.current = false;
      const frameType = core.render(performance.now(), RENDER_BUDGET_MS);
      if (frameType < 0) {
        // Negative return = core not initialized yet. Do NOT re-arm in a
        // tight loop on it — keep the dirty flag so the next invalidate()
        // retries the frame instead.
        dirtyRef.current = true;
        return;
      }
      if (!firstFrameLogged) {
        firstFrameLogged = true;
        setStatus('ready — init_gl=0, scene drawn');
        console.log(
          `[spike-tiling] init_gl=0, first frame rendered (frameType=${frameType})`,
        );
      }
      // Surface the last frame's metrics + VRAM in the HUD (8a.3). Read AFTER
      // render (the counters are reset at frame start, populated across the frame).
      setMetrics(core.readFrameMetrics());
      // Partial frame OR invalidated mid-render → render again next frame.
      // Full + clean → sleep (render-on-demand).
      if (frameType === 1 || dirtyRef.current) {
        rafId = requestAnimationFrame(tick);
      }
    };

    /** Mark state dirty and wake the loop if it's asleep. */
    const invalidate = () => {
      dirtyRef.current = true;
      if (cancelled) return;
      if (rafId === 0) rafId = requestAnimationFrame(tick);
    };
    invalidateRef.current = invalidate;

    /** Pointer capture can throw on synthetic events (no real pointer) — ignore. */
    const capture = (pointerId: number) => {
      try {
        canvas.setPointerCapture(pointerId);
      } catch {
        // No active pointer — synthetic dispatch.
      }
    };

    const setViewport = () => {
      const core = coreRef.current;
      if (!core) return;
      const cam = cameraRef.current;
      core.setViewport(
        cam.x,
        cam.y,
        cam.scale,
        canvas.width,
        canvas.height,
        window.devicePixelRatio,
      );
    };

    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const cam = cameraRef.current;
      const factor = Math.exp(-e.deltaY * 0.001);
      cam.scale = Math.max(0.02, Math.min(10, cam.scale * factor));
      setViewport();
      invalidate();
    };

    const onPointerDown = (e: PointerEvent) => {
      const core = coreRef.current;
      const graph = graphRef.current;
      const serializer = serializerRef.current;
      if (!core || !graph || !serializer) return;

      // Right button (or middle) → pan; left → try to grab a node to drag.
      if (e.button === 2 || e.button === 1) {
        const cam = cameraRef.current;
        panDrag = {
          startX: e.clientX,
          startY: e.clientY,
          camX: cam.x,
          camY: cam.y,
        };
        capture(e.pointerId);
        return;
      }
      if (e.button === 0) {
        // Pick the first root node as the drag target — good enough to PROVE
        // the modifier path drives the renderer (no hit-testing in the spike).
        const rootId = graph.getRootIds()[0];
        if (rootId === undefined) return;
        const internedId = serializer.internedId(rootId);
        if (internedId === undefined) return;
        nodeDrag = {
          internedId,
          nodeId: rootId,
          startX: e.clientX,
          startY: e.clientY,
        };
        capture(e.pointerId);
      }
    };

    const onPointerMove = (e: PointerEvent) => {
      const core = coreRef.current;
      if (!core) return;
      if (panDrag) {
        const cam = cameraRef.current;
        cam.x = panDrag.camX - (e.clientX - panDrag.startX) / cam.scale;
        cam.y = panDrag.camY - (e.clientY - panDrag.startY) / cam.scale;
        setViewport();
        invalidate();
        return;
      }
      if (nodeDrag) {
        const cam = cameraRef.current;
        const tx = (e.clientX - nodeDrag.startX) / cam.scale;
        const ty = (e.clientY - nodeDrag.startY) / cam.scale;
        core.setModifier(nodeDrag.internedId, tx, ty);
        invalidate();
      }
    };

    const onPointerUp = (e: PointerEvent) => {
      try {
        canvas.releasePointerCapture(e.pointerId);
      } catch {
        // No active capture — ignore.
      }
      if (panDrag) {
        panDrag = null;
        return;
      }
      if (nodeDrag) {
        const finished = nodeDrag;
        nodeDrag = null;
        const core = coreRef.current;
        const graph = graphRef.current;
        const serializer = serializerRef.current;
        const d = docRef.current;
        if (!core || !graph || !serializer || !d) return;
        const cam = cameraRef.current;
        const tx = (e.clientX - finished.startX) / cam.scale;
        const ty = (e.clientY - finished.startY) / cam.scale;
        if (tx === 0 && ty === 0) {
          core.cleanModifiers();
          invalidate();
          return;
        }
        // Commit the move to the doc, then re-land it via an incremental delta
        // and drop the transient modifier (presence → committed handoff).
        void d
          .atomic('Move', () => {
            const node = graph.getNode(finished.nodeId);
            if (!node) return;
            const t = node.components.transform;
            graph.updateComponent(finished.nodeId, 'transform', {
              x: t.x + tx,
              y: t.y + ty,
            });
          })
          .then(() => {
            core.applyDeltas(serializer.serializeIncremental());
            core.cleanModifiers();
            invalidate();
          });
      }
    };

    const onContextMenu = (e: Event) => e.preventDefault();

    void (async () => {
      try {
        const [core, opened] = await Promise.all([
          loadRenderCore(canvas),
          WorkspaceDoc.open({
            workspaceId: `tiling-${sceneId}`,
            workspaceName: sceneId,
          }),
        ]);
        if (cancelled) {
          void opened.destroy();
          return;
        }
        doc = opened;
        docRef.current = opened;
        coreRef.current = core;

        const sceneGraph = opened.getPages()[0]?.sceneGraph;
        if (!sceneGraph)
          throw new Error('No page scene graph on the opened doc.');
        if (sceneGraph.getRootIds().length === 0) {
          await opened.atomic('Bench scene', () =>
            buildBenchScene(sceneGraph, sceneId as BenchSceneId),
          );
        }
        if (cancelled) return;
        graphRef.current = sceneGraph;

        // Bulk-load the scene into the Rust mirror.
        // The spike drives no overlay — an empty LocalScene is pass-through.
        const serializer = new DeltaSerializerV2(
          sceneGraph,
          new LocalScene(sceneGraph),
        );
        serializerRef.current = serializer;
        core.applyDeltas(serializer.serializeBulk());

        // Initial camera + viewport.
        setViewport();

        // Input wiring.
        canvas.addEventListener('wheel', onWheel, { passive: false });
        canvas.addEventListener('pointerdown', onPointerDown);
        canvas.addEventListener('pointermove', onPointerMove);
        canvas.addEventListener('pointerup', onPointerUp);
        canvas.addEventListener('contextmenu', onContextMenu);

        // Kick the first frame through the render-on-demand driver.
        invalidate();
      } catch (err) {
        if (cancelled) return;
        const msg = err instanceof Error ? err.message : String(err);
        setError(msg);
        setStatus('error');
        console.error('[spike-tiling] load failed:', err);
      }
    })();

    return () => {
      cancelled = true;
      if (rafId) cancelAnimationFrame(rafId);
      invalidateRef.current = () => {};
      canvas.removeEventListener('wheel', onWheel);
      canvas.removeEventListener('pointerdown', onPointerDown);
      canvas.removeEventListener('pointermove', onPointerMove);
      canvas.removeEventListener('pointerup', onPointerUp);
      canvas.removeEventListener('contextmenu', onContextMenu);
      coreRef.current = null;
      if (doc) void doc.destroy();
    };
  });

  /**
   * Drive one scenario: start the sampler, mutate state each rAF until
   * `durationMs` elapses, then stop and return the summary. Scenario callbacks
   * only mutate state (set_viewport / set_modifier / apply_deltas) + call
   * `invalidateRef.current()` — the mount loop owns the single `core.render`
   * per displayed frame.
   */
  async function runScenario(
    sampler: FrameSampler,
    durationMs: number,
    onFrame: (elapsedMs: number) => void,
  ): Promise<FrameSummary> {
    sampler.start();
    const tStart = performance.now();
    for (;;) {
      const now = await nextFrame();
      const elapsed = now - tStart;
      onFrame(elapsed);
      if (elapsed >= durationMs) break;
    }
    return sampler.stop();
  }

  async function run() {
    const core = coreRef.current;
    const canvas = canvasRef.current;
    const serializer = serializerRef.current;
    if (running || !core || !canvas || !serializer || !isBenchSceneId(sceneId))
      return;
    setRunning(true);
    try {
      const sampler = new FrameSampler();
      const cam = cameraRef.current;
      const dpr = window.devicePixelRatio;

      const idle = await runScenario(sampler, IDLE_MS, () => {});

      const pan = await runScenario(sampler, PAN_MS, (t) => {
        const p = panPosition(t);
        core.setViewport(p.x, p.y, cam.scale, canvas.width, canvas.height, dpr);
        invalidateRef.current();
      });

      const zoom = await runScenario(sampler, ZOOM_MS, (t) => {
        core.setViewport(
          cam.x,
          cam.y,
          zoomScale(t),
          canvas.width,
          canvas.height,
          dpr,
        );
        invalidateRef.current();
      });

      // Drag: grab the first root node and slide it with the modifier path.
      const drag = await runDrag(sampler, core, serializer);

      // Restore the interactive camera.
      core.setViewport(
        cam.x,
        cam.y,
        cam.scale,
        canvas.width,
        canvas.height,
        dpr,
      );
      invalidateRef.current();

      const benchResult: BenchResult = {
        sceneId,
        env: {
          ua: navigator.userAgent,
          dpr,
          date: new Date().toISOString(),
        },
        openTimeMs: 0,
        scenarios: { idle, pan, zoom, drag },
      };

      console.table(benchResult.scenarios);
      (
        window as unknown as { __TILING_RESULT__?: BenchResult }
      ).__TILING_RESULT__ = benchResult;
      setResult(benchResult);
    } finally {
      setRunning(false);
    }
  }

  async function runDrag(
    sampler: FrameSampler,
    core: LoadedRenderCore,
    serializer: DeltaSerializerV2,
  ): Promise<FrameSummary> {
    const graph = graphRef.current;
    if (!graph) return runScenario(sampler, DRAG_MS, () => {});
    const rootId = graph.getRootIds()[0];
    const internedId =
      rootId !== undefined ? serializer.internedId(rootId) : undefined;
    if (internedId === undefined)
      return runScenario(sampler, DRAG_MS, () => {});

    const summary = await runScenario(sampler, DRAG_MS, (t) => {
      const tx = Math.sin((t / DRAG_MS) * Math.PI * 4) * 200;
      core.setModifier(internedId, tx, 0);
      invalidateRef.current();
    });
    core.cleanModifiers();
    invalidateRef.current();
    return summary;
  }

  /**
   * Replay the SAME fixed camera script as the native `examples/bench.rs` over
   * the currently-loaded scene, collecting one `readFrameMetrics()` per frame.
   * Drives `core.render` DIRECTLY per frame (exactly like the native bench's
   * explicit per-keyframe render), so each captured snapshot maps 1:1 to a
   * driven frame; the rAF-driven mount loop stays asleep meanwhile (nothing
   * invalidates). Dumps the rows as NDJSON + CSV to the console so the wasm
   * numbers are diffable against the native NDJSON, with a per-phase summary line.
   */
  async function runBench() {
    const core = coreRef.current;
    const canvas = canvasRef.current;
    const serializer = serializerRef.current;
    const graph = graphRef.current;
    if (
      running ||
      !core ||
      !canvas ||
      !graph ||
      !serializer ||
      !isBenchSceneId(sceneId)
    )
      return;
    setRunning(true);
    try {
      const dpr = window.devicePixelRatio;
      // Drag target: the first root node (the fixtures' id 1 analogue here).
      const rootId = graph.getRootIds()[0];
      const dragId =
        rootId !== undefined ? serializer.internedId(rootId) : undefined;

      const rows: BenchMetricsRow[] = [];
      let frame = 0;
      for (const kf of BENCH_SCRIPT) {
        let tx = 0;
        let scale = kf.scale;
        for (let held = 0; held < kf.holdFrames; held++) {
          // Advance the within-phase sweep (pan / zoom) per held frame — same
          // ordering as the native keyframe (scale multiplies AFTER the 1st frame).
          tx += kf.panStepX;
          if (held > 0) scale *= kf.scaleMul;

          // Drag phase: set the presence overlay BEFORE the frame so its
          // re-dirtied tiles paint this frame (the warm re-raster path).
          if (kf.phase === 'drag' && dragId !== undefined) {
            const d = held * 2.0;
            core.setModifier(dragId, d, d);
          }

          core.setViewport(tx, 0, scale, canvas.width, canvas.height, dpr);
          const wall = performance.now();
          core.render(performance.now(), RENDER_BUDGET_MS);
          const ms = performance.now() - wall;
          rows.push({ phase: kf.phase, frame, ms, ...core.readFrameMetrics() });
          frame += 1;
          // Yield to the browser so frames present + the tab stays responsive.
          await nextFrame();
        }
        if (kf.phase === 'drag') core.cleanModifiers();
      }

      // Restore the interactive camera + wake the mount loop to repaint it.
      const cam = cameraRef.current;
      core.setViewport(
        cam.x,
        cam.y,
        cam.scale,
        canvas.width,
        canvas.height,
        dpr,
      );
      invalidateRef.current();

      dumpBenchRows(sceneId, rows);
    } finally {
      setRunning(false);
    }
  }

  return (
    <div
      style={{ display: 'flex', flexDirection: 'column', gap: 12, padding: 16 }}
    >
      <div style={{ font: '13px monospace', color: '#222' }}>
        <b>Tiling spike (D.6)</b> — scene: <b>{sceneId}</b> · status:{' '}
        <span data-spike-status>{status}</span>
      </div>
      {error && (
        <div
          style={{
            font: '12px monospace',
            color: '#c00',
            whiteSpace: 'pre-wrap',
          }}
        >
          {error}
        </div>
      )}
      <canvas
        ref={canvasRef}
        style={{
          width: CANVAS_W,
          height: CANVAS_H,
          border: '1px solid #ccc',
          touchAction: 'none',
          cursor: 'grab',
        }}
      />
      <div style={{ font: '12px monospace', color: '#666' }}>
        Wheel = zoom · right-drag = pan · left-drag = move the first node.
      </div>
      <div
        style={{
          position: 'fixed',
          top: 8,
          right: 8,
          zIndex: 9999,
          background: 'rgba(0,0,0,0.85)',
          color: '#fff',
          font: '12px monospace',
          padding: 12,
          borderRadius: 8,
          maxWidth: 420,
          maxHeight: '90vh',
          overflow: 'auto',
        }}
      >
        <div style={{ marginBottom: 8 }}>
          tiling: <b>{sceneId}</b>
        </div>
        <div style={{ display: 'flex', gap: 8, marginBottom: 8 }}>
          <button
            type='button'
            onClick={() => void run()}
            disabled={running || !!error}
          >
            {running ? 'Running…' : 'RUN'}
          </button>
          <button
            type='button'
            onClick={() => void runBench()}
            disabled={running || !!error}
          >
            run bench script
          </button>
        </div>
        {metrics && (
          <pre
            style={{ margin: '0 0 8px', lineHeight: 1.4 }}
            data-spike-metrics
          >
            {`frame:    ${metrics.frameType === 0 ? 'Full' : 'Partial'}\n`}
            {`painted:  ${metrics.tilesPainted}  pending: ${metrics.tilesPendingRemaining}\n`}
            {`hits:     ${metrics.cacheHits}  misses: ${metrics.cacheMisses}  reraster: ${metrics.tilesRerastered}\n`}
            {`walk:     ${metrics.paintWalkNodes}  save_layers: ${metrics.saveLayers}  fx_rebakes: ${metrics.effectRebakes}  inst_rebakes: ${metrics.instanceRebakes}\n`}
            {`evict:    ${metrics.evictions}  decodes: ${metrics.imageDecodes}  uploads: ${metrics.imageUploads}  reindex: ${metrics.reindexActive}\n`}
            {`timing µs: total ${metrics.totalFrameUs}  delta ${metrics.deltaApplyUs}  reindex ${metrics.reindexUs}  decode ${metrics.decodeUs}\n`}
            {`  inst ${metrics.instanceSnapshotUs}  text ${metrics.textLayoutUs}  tile_paint ${metrics.tilePaintUs}\n`}
            {`  blit ${metrics.blitVisibleUs}  chrome ${metrics.blitChromeUs}  flush ${metrics.flushSubmitUs}\n`}
            {`vram:     ${(metrics.vramResourceBytes / 1_048_576).toFixed(1)} MiB (${metrics.vramResourceCount} res, ${(metrics.vramPurgeableBytes / 1_048_576).toFixed(1)} MiB purgeable)\n`}
            {`  tile:   ${(metrics.vramTileEst / 1_048_576).toFixed(1)} MiB  inst: ${(metrics.vramInstanceEst / 1_048_576).toFixed(1)} MiB  img: ${(metrics.vramImageEst / 1_048_576).toFixed(1)} MiB`}
          </pre>
        )}
        {result && <pre>{JSON.stringify(result, null, 2)}</pre>}
      </div>
    </div>
  );
}
