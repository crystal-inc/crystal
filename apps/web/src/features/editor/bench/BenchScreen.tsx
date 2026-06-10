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
import { useViewport } from '@/features/editor/core/hooks/useViewport';
import { FrameSampler, type BenchResult, type FrameSummary } from './metrics';
import { BENCH_SCENES, buildBenchScene, type BenchSceneId } from './buildBenchScene';
import { panPosition, zoomScale, dispatchDragFrame } from './scenarios';

const IDLE_MS = 5_000;
const PAN_MS = 10_000;
const ZOOM_MS = 10_000;
const DRAG_MS = 5_000;

function isBenchSceneId(id: string): id is BenchSceneId {
  return id in BENCH_SCENES;
}

/** Resolve immediately on the next animation frame. */
function nextFrame(): Promise<number> {
  return new Promise((resolve) => requestAnimationFrame(resolve));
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

export function BenchScreen({ sceneId }: { sceneId: string }) {
  const [ready, setReady] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [openTimeMs, setOpenTimeMs] = useState(0);
  const [result, setResult] = useState<BenchResult | null>(null);
  const [running, setRunning] = useState(false);

  const viewport = useViewport();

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

  async function run() {
    if (running || !isBenchSceneId(sceneId)) return;
    setRunning(true);
    try {
      const sampler = new FrameSampler();

      const idle = await runScenario(sampler, IDLE_MS, () => {});

      const pan = await runScenario(sampler, PAN_MS, (t) => {
        viewport.setViewport({ ...panPosition(t) });
      });

      const zoom = await runScenario(sampler, ZOOM_MS, (t) => {
        viewport.setViewport({ scale: zoomScale(t) });
      });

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

    // Select the center node first via a synthetic click so the subsequent
    // drag has a grabbed target.
    const rect = canvas.getBoundingClientRect();
    const cx = rect.left + rect.width / 2;
    const cy = rect.top + rect.height / 2;
    for (const type of ['pointerdown', 'pointerup'] as const) {
      canvas.dispatchEvent(
        new PointerEvent(type, {
          clientX: cx,
          clientY: cy,
          pointerId: 1,
          isPrimary: true,
          bubbles: true,
          buttons: 1,
        }),
      );
    }

    // Explicit pointerdown to BEGIN the drag — the rAF loop never sees t===0
    // (the first elapsed is ~16ms), so the tMs===0 branch must be fired here.
    dispatchDragFrame(canvas, 0, DRAG_MS);
    const summary = await runScenario(sampler, DRAG_MS, (t) => {
      dispatchDragFrame(canvas, t, DRAG_MS);
    });
    // Release.
    dispatchDragFrame(canvas, DRAG_MS, DRAG_MS);
    return summary;
  }

  return (
    <>
      {ready && !error && <PrimaryLayout workspaceId={`bench-${sceneId}`} />}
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
    </>
  );
}
