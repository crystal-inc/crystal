/**
 * Dev-only `/bench/:sceneId` perf-baseline harness.
 *
 * Mounts the REAL editor (`PrimaryLayout`) on a bench-populated WorkspaceDoc,
 * then runs scripted measurement scenarios (idle / pan / zoom / drag) through
 * the real hook actions + the real input path, printing a `BenchResult`.
 *
 * The doc is opened HERE (before rendering the editor) so the scene can be
 * populated once when empty; the editor's own `WorkspaceDoc.open` coalesces
 * onto the same pooled instance, so there is exactly one doc per bench id.
 */
import { useState } from 'react';
import { useMountEffect } from '@repo/shared/react';
import { WorkspaceDoc } from '@repo/workspace';
import { PrimaryLayout } from '@/features/editor/templates/primary';
import { useViewportActions } from '@/features/editor/core/hooks/useViewport';
import { FrameSampler, type BenchResult, type FrameSummary } from './metrics';
import { BENCH_SCENES, buildBenchScene, type BenchSceneId } from './buildBenchScene';
import { panPosition, zoomScale, dispatchDragFrame } from './scenarios';
import { isModernBenchScene } from './modern/catalog';
import { ModernBenchScreen } from './modern/ModernBenchScreen';

const IDLE_MS = 5_000;
const PAN_MS = 10_000;
const ZOOM_MS = 10_000;
const DRAG_MS = 5_000;

/**
 * Deterministic viewport baseline every scenario starts from. Scenarios mutate
 * the shared viewport (the zoom sweep ends at scale≈0.1, pan leaves an offset);
 * without a reset the next scenario — or the next RUN — measures a dirty state.
 */
const BASELINE_VIEWPORT = { x: 0, y: 0, scale: 1 } as const;

/**
 * The renderer's SelectionHandler counts a pointerdown within
 * `DOUBLE_CLICK_THRESHOLD` (300ms, packages/renderer/src/config.ts) of the
 * previous one as a double-click — which on a text node enters text editing
 * instead of starting a drag. The drag scenario waits this long between the
 * select click and the drag's pointerdown.
 */
const DOUBLE_CLICK_GUARD_MS = 350;

/**
 * Client-space center of a known node at the baseline viewport. The bench
 * scene grid starts at world (0,0); the first node occupies world
 * (0,0)-(100,100), so its center is world (50,50). The renderer maps
 * world → canvas-relative screen as `world * scale + viewport.{x,y}`
 * (see `screenToWorld` in @repo/engine/geometry), which at the baseline
 * (x: 0, y: 0, scale: 1) is the identity — so the node center sits 50px
 * from the canvas's top-left corner.
 */
const NODE_CENTER_WORLD = { x: 50, y: 50 } as const;

function isBenchSceneId(id: string): id is BenchSceneId {
  return id in BENCH_SCENES;
}

/** Resolve immediately on the next animation frame. */
function nextFrame(): Promise<number> {
  return new Promise((resolve) => requestAnimationFrame(resolve));
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Run one scenario: start the sampler, drive `onFrame` each rAF until
 * `durationMs` elapses, then stop and return the summary.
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

/**
 * `BenchScreen` itself MUST stay free of per-frame store subscriptions: it
 * parents `<PrimaryLayout>` (the whole editor tree, unmemoized), so if it
 * subscribed to viewport x/y/scale, every per-frame `setViewport` during the
 * pan/zoom scenarios would re-render the entire editor through React — the
 * measured numbers would then include React reconciliation overhead that
 * production input paths don't have. The HUD + run loop live in `BenchHud`,
 * a sibling leaf whose re-renders never touch the editor subtree (and which
 * itself only uses the never-re-rendering `useViewportActions`).
 */
export function BenchScreen({ sceneId }: { sceneId: string }) {
  if (isModernBenchScene(sceneId))
    return <ModernBenchScreen key={sceneId} sceneId={sceneId} />;
  return <RendererBenchScreen sceneId={sceneId} />;
}

function RendererBenchScreen({ sceneId }: { sceneId: string }) {
  const [ready, setReady] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [openTimeMs, setOpenTimeMs] = useState(0);

  useMountEffect(() => {
    if (!isBenchSceneId(sceneId)) {
      setError(`Unknown bench scene "${sceneId}". Known: ${Object.keys(BENCH_SCENES).join(', ')}`);
      return;
    }

    let cancelled = false;
    let doc: WorkspaceDoc | null = null;
    const t0 = performance.now();

    void (async () => {
      const opened = await WorkspaceDoc.open({
        workspaceId: `bench-${sceneId}`,
        workspaceName: sceneId,
      });
      if (cancelled) {
        // Lost a StrictMode double-mount race — release our own handle.
        void opened.destroy();
        return;
      }
      doc = opened;

      const sceneGraph = opened.getPages()[0]?.sceneGraph;
      if (sceneGraph && sceneGraph.getRootIds().length === 0) {
        await opened.atomic('Bench scene', () => buildBenchScene(sceneGraph, sceneId));
      }

      if (cancelled) return;
      setReady(true);
      // Measure open time on the first frame after the editor is allowed to mount.
      void nextFrame().then(() => {
        if (!cancelled) setOpenTimeMs(performance.now() - t0);
      });
    })();

    return () => {
      cancelled = true;
      // Fire-and-forget release — the editor's bootstrap holds its own pooled
      // ref, so dropping ours never tears the warm doc down underneath it.
      if (doc) void doc.destroy();
    };
  });

  return (
    <>
      {ready && !error && <PrimaryLayout workspaceId={`bench-${sceneId}`} />}
      <BenchHud sceneId={sceneId} ready={ready} error={error} openTimeMs={openTimeMs} />
    </>
  );
}

/**
 * HUD + scripted run loop. A leaf component — the editor layout is NOT its
 * child, so its state updates (result / running) and any store subscriptions
 * can never re-render the editor tree mid-measurement.
 */
function BenchHud({
  sceneId,
  ready,
  error,
  openTimeMs,
}: {
  sceneId: string;
  ready: boolean;
  error: string | null;
  openTimeMs: number;
}) {
  const [result, setResult] = useState<BenchResult | null>(null);
  const [running, setRunning] = useState(false);

  // Actions only — stable refs, never re-renders this component.
  const { setViewport } = useViewportActions();

  /** Reset the shared viewport to the deterministic baseline and let it land. */
  async function resetViewportToBaseline() {
    setViewport({ ...BASELINE_VIEWPORT });
    await nextFrame();
  }

  async function run() {
    if (running || !isBenchSceneId(sceneId)) return;
    setRunning(true);
    try {
      const sampler = new FrameSampler();

      await resetViewportToBaseline();
      const idle = await runScenario(sampler, IDLE_MS, () => {});

      await resetViewportToBaseline();
      const pan = await runScenario(sampler, PAN_MS, (t) => {
        setViewport({ ...panPosition(t) });
      });

      await resetViewportToBaseline();
      const zoom = await runScenario(sampler, ZOOM_MS, (t) => {
        setViewport({ scale: zoomScale(t) });
      });

      await resetViewportToBaseline();
      const drag = await runDrag(sampler);

      const benchResult: BenchResult = {
        sceneId,
        env: {
          ua: navigator.userAgent,
          dpr: window.devicePixelRatio,
          date: new Date().toISOString(),
          commit: import.meta.env.VITE_COMMIT ?? 'unknown',
        },
        openTimeMs,
        scenarios: { idle, pan, zoom, drag },
      };

      console.table(benchResult.scenarios);
      (window as unknown as { __BENCH_RESULT__?: BenchResult }).__BENCH_RESULT__ = benchResult;
      setResult(benchResult);
    } finally {
      setRunning(false);
    }
  }

  async function runDrag(sampler: FrameSampler): Promise<FrameSummary> {
    const canvas = document.querySelector('canvas');
    if (!canvas) return runScenario(sampler, DRAG_MS, () => {});

    // Grab point: the center of the FIRST bench node, in client space. With
    // the viewport at the baseline, world (50,50) maps 1:1 to 50px from the
    // canvas's top-left — a guaranteed node hit (the screen center could land
    // in a grid gap and start a marquee instead of a node drag).
    const rect = canvas.getBoundingClientRect();
    const origin = {
      clientX: rect.left + NODE_CENTER_WORLD.x,
      clientY: rect.top + NODE_CENTER_WORLD.y,
    };

    // Select the target node first via a synthetic click so the subsequent
    // drag has a grabbed target. A real pointerup carries `buttons: 0`.
    for (const type of ['pointerdown', 'pointerup'] as const) {
      canvas.dispatchEvent(
        new PointerEvent(type, {
          clientX: origin.clientX,
          clientY: origin.clientY,
          pointerId: 1,
          isPrimary: true,
          bubbles: true,
          buttons: type === 'pointerup' ? 0 : 1,
        }),
      );
    }

    // Wait out the renderer's double-click window: a drag pointerdown landing
    // within DOUBLE_CLICK_THRESHOLD of the select click registers as a
    // double-click (on a text node that enters text editing — no drag starts).
    await sleep(DOUBLE_CLICK_GUARD_MS);

    // Explicit pointerdown to BEGIN the drag — the rAF loop never sees t===0
    // (the first elapsed is ~16ms), so the tMs===0 branch must be fired here.
    dispatchDragFrame(canvas, 0, DRAG_MS, origin);
    const summary = await runScenario(sampler, DRAG_MS, (t) => {
      // Clamp in-loop frames to pointermove (t >= DRAG_MS would dispatch a
      // pointerup) so the explicit release below is the ONLY pointerup.
      if (t > 0 && t < DRAG_MS) dispatchDragFrame(canvas, t, DRAG_MS, origin);
    });
    // Release — exactly one pointerup ends the drag.
    dispatchDragFrame(canvas, DRAG_MS, DRAG_MS, origin);
    return summary;
  }

  return (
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
      {error ? (
        <div style={{ color: '#f88' }}>{error}</div>
      ) : (
        <>
          <div style={{ marginBottom: 8 }}>
            bench: <b>{sceneId}</b> {ready ? '(ready)' : '(loading…)'}
          </div>
          <button
            type="button"
            onClick={() => void run()}
            disabled={!ready || running}
            style={{ marginBottom: 8 }}
          >
            {running ? 'Running…' : 'RUN'}
          </button>
          {result && <pre>{JSON.stringify(result, null, 2)}</pre>}
        </>
      )}
    </div>
  );
}
