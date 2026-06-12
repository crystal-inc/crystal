/**
 * Spike #0a — Skia/WASM interactive rect with a presence + commit loop.
 *
 * Dev-only screen (route `/spike-skia`). Validates the renderer-v2 toolchain
 * end-to-end:
 *   - JS↔WASM WebGL2 init (`@repo/render-core` Ganesh/Skia surface).
 *   - the read-only graph path (rAF reads the committed transform from the doc).
 *   - the presence/commit loop: drag writes to a LOCAL override (NOT the graph);
 *     pointerup commits through a `CanvasStateProvider`-shaped `commit(label, fn)`.
 *
 * After a page refresh the rect stays where it was committed — proving the
 * commit reached the WorkspaceDoc + IndexedDB.
 *
 * Minimal by design: one rectangle, inline styles, no production wiring.
 */
import { useRef, useState } from 'react';
import { useMountEffect } from '@repo/shared/react';
import { loadRenderCore } from './loadRenderCore';
import { openSpikeContext, type SpikeContext } from './spikeProviders';

const CANVAS_W = 800;
const CANVAS_H = 600;

interface DragState {
  pointerStartX: number;
  pointerStartY: number;
  rectStartX: number;
  rectStartY: number;
}

export function SkiaSpikeScreen() {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [status, setStatus] = useState('loading…');
  const [ttfrMs, setTtfrMs] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);

  useMountEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;

    // Explicit pixel-buffer size must match what we pass to init_gl.
    canvas.width = CANVAS_W;
    canvas.height = CANVAS_H;

    let cancelled = false;
    let rafId = 0;
    let ctx: SpikeContext | null = null;

    // The presence override — the LOCAL drag position. While non-null, the rAF
    // loop draws from here instead of the committed graph transform. NEVER
    // written to the graph during a drag.
    let dragOverride: { x: number; y: number } | null = null;
    let drag: DragState | null = null;

    const tLoadStart = performance.now();

    const onPointerDown = (e: PointerEvent) => {
      if (!ctx) return;
      const node = ctx.graph.getNode(ctx.rectId);
      if (!node) return;
      const t = node.components.transform;
      drag = {
        pointerStartX: e.clientX,
        pointerStartY: e.clientY,
        rectStartX: t.x,
        rectStartY: t.y,
      };
      dragOverride = { x: t.x, y: t.y };
      canvas.setPointerCapture(e.pointerId);
    };

    const onPointerMove = (e: PointerEvent) => {
      if (!drag) return;
      // Writes NOTHING to the graph — only the local override.
      dragOverride = {
        x: drag.rectStartX + (e.clientX - drag.pointerStartX),
        y: drag.rectStartY + (e.clientY - drag.pointerStartY),
      };
    };

    const onPointerUp = async (e: PointerEvent) => {
      if (!ctx || !drag || !dragOverride) {
        drag = null;
        dragOverride = null;
        return;
      }
      const committed = dragOverride;
      const { provider, graph, rectId } = ctx;
      try {
        canvas.releasePointerCapture(e.pointerId);
      } catch {
        // No active capture — ignore.
      }
      drag = null;
      // Commit through the provider's labeled write. After this the rAF loop
      // reads the position back from the graph (override cleared), so it must
      // stay in place.
      try {
        await provider.commit('Move', () => {
          graph.updateComponent(rectId, 'transform', { x: committed.x, y: committed.y });
        });
      } catch (err) {
        console.error('[spike-skia] commit failed:', err);
      } finally {
        dragOverride = null;
      }
    };

    /** Named wrapper so cleanup can remove the exact listener reference. */
    const onPointerUpListener = (e: PointerEvent) => {
      void onPointerUp(e);
    };

    void (async () => {
      try {
        const [loaded, spikeCtx] = await Promise.all([
          loadRenderCore(canvas),
          openSpikeContext(),
        ]);
        if (cancelled) {
          void spikeCtx.doc.destroy();
          return;
        }
        ctx = spikeCtx;

        canvas.addEventListener('pointerdown', onPointerDown);
        canvas.addEventListener('pointermove', onPointerMove);
        canvas.addEventListener('pointerup', onPointerUpListener);

        let firstFrameLogged = false;
        const tick = () => {
          if (cancelled || !ctx) return;
          const node = ctx.graph.getNode(ctx.rectId);
          if (node) {
            const t = node.components.transform;
            const eff = dragOverride ?? { x: t.x, y: t.y };
            loaded.drawFrame(eff.x, eff.y);
            if (!firstFrameLogged) {
              firstFrameLogged = true;
              const ttfr = performance.now() - tLoadStart;
              setTtfrMs(ttfr);
              setStatus('ready — init_gl returned 0');
              // eslint-disable-next-line no-console
              console.log(`[spike-skia] init_gl=0, first frame at TTFR=${ttfr.toFixed(1)}ms`);
            }
          }
          rafId = requestAnimationFrame(tick);
        };
        rafId = requestAnimationFrame(tick);
      } catch (err) {
        if (cancelled) return;
        const msg = err instanceof Error ? err.message : String(err);
        setError(msg);
        setStatus('error');
        // eslint-disable-next-line no-console
        console.error('[spike-skia] load failed:', err);
      }
    })();

    return () => {
      cancelled = true;
      if (rafId) cancelAnimationFrame(rafId);
      canvas.removeEventListener('pointerdown', onPointerDown);
      canvas.removeEventListener('pointermove', onPointerMove);
      canvas.removeEventListener('pointerup', onPointerUpListener);
      if (ctx) void ctx.doc.destroy();
    };
  });

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 12, padding: 16 }}>
      <div style={{ font: '13px monospace', color: '#222' }}>
        <b>Skia spike #0a</b> — status: <span data-spike-status>{status}</span>
        {ttfrMs != null && <> · TTFR: {ttfrMs.toFixed(1)}ms</>}
      </div>
      {error && (
        <div style={{ font: '12px monospace', color: '#c00', whiteSpace: 'pre-wrap' }}>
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
        Drag the blue rect. Release commits to the doc; reload to confirm it persists.
      </div>
    </div>
  );
}
