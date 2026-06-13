/**
 * THROWAWAY phase-7 GATE-7 chrome-pass spike — route `/spike-chrome`.
 *
 * Proves render-core can draw the editing CHROME (selection box + 8 resize
 * handles) as a SCREEN-SPACE pass over the GPU-painted content:
 *   (a) crisp — handles stay ~7 constant DEVICE px and the box stroke a hairline
 *       at zoom 0.5 / 1 / 4 (NOT zoom-scaled, NOT blurred),
 *   (b) sync-no-swim — the chrome box sits exactly on the painted rect's edges at
 *       every zoom + after a pan (same viewport projection as the content blit),
 *   (c) frame-tight — `set_chrome_box` + `render` ≤ ~16 ms.
 *
 * The scene is ONE rect node (world box RECT_*) painted by render-core's tile
 * pipeline. Each frame we push that SAME world box to `set_chrome_box`, so the
 * chrome must land exactly on the painted rect.
 *
 * Playwright adjudication surface — `window.__chromeSpike`:
 *   { ready, chromeMs, rect: {x,y,w,h}, camera: {x,y,scale}, dpr }
 * Controls: buttons (zoom 0.5/1/4, pan), or wheel = zoom / right-drag = pan.
 */
import { useRef, useState } from 'react';
import { useMountEffect } from '@repo/shared/react';
import { WorkspaceDoc } from '@repo/workspace';
import { LocalScene, type SceneGraph } from '@repo/engine/scene';
import { createNode } from '@repo/engine/nodes';
import { solidFill } from '@repo/paint';
import { DeltaSerializerV2 } from '@repo/renderer/render-core/DeltaSerializerV2';
import { buildChromeState } from '@repo/renderer/render-core/ChromeStateBuilder';
import { serializeChrome } from '@repo/renderer/render-core/encodeChrome';
import { loadRenderCore, type LoadedRenderCore } from './loadRenderCore';

const CANVAS_W = 1000;
const CANVAS_H = 700;
const RENDER_BUDGET_MS = 16;

// The single rect node's WORLD box — the chrome must wrap exactly this. The
// chrome projects this world box with the SAME viewport the content blit uses,
// so the chrome's edges land on the painted rect's edges (the sync proof).
const RECT_X = 300;
const RECT_Y = 220;
const RECT_W = 360;
const RECT_H = 240;

interface ChromeSpikeGlobal {
  ready: boolean;
  /** Last `set_chrome_box` + `render` duration in ms (frame-tight gate). */
  chromeMs: number;
  rect: { x: number; y: number; w: number; h: number };
  camera: { x: number; y: number; scale: number };
  dpr: number;
}

declare global {
  interface Window {
    __chromeSpike?: ChromeSpikeGlobal;
    /** Imperative camera setter for the Playwright driver. */
    __chromeSpikeSetCamera?: (x: number, y: number, scale: number) => void;
  }
}

interface Camera {
  x: number;
  y: number;
  scale: number;
}

export function ChromeSpikeScreen() {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [status, setStatus] = useState('loading…');
  const [error, setError] = useState<string | null>(null);
  const [hud, setHud] = useState({ scale: 1, chromeMs: 0 });

  useMountEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;

    // Backing store at devicePixelRatio so render-core paints at full device
    // resolution (crisp on retina); CSS keeps it at CANVAS_W/H.
    const dpr = window.devicePixelRatio || 1;
    canvas.width = Math.round(CANVAS_W * dpr);
    canvas.height = Math.round(CANVAS_H * dpr);

    let cancelled = false;
    let rafId = 0;
    let doc: WorkspaceDoc | null = null;
    let core: LoadedRenderCore | null = null;
    let graph: SceneGraph | null = null;

    const camera: Camera = { x: 0, y: 0, scale: 1 };

    const global: ChromeSpikeGlobal = {
      ready: false,
      chromeMs: 0,
      rect: { x: RECT_X, y: RECT_Y, w: RECT_W, h: RECT_H },
      camera: { ...camera },
      dpr,
    };
    window.__chromeSpike = global;

    const pushViewport = () => {
      if (!core) return;
      core.setViewport(camera.x, camera.y, camera.scale, canvas.width, canvas.height, dpr);
    };

    // ONE render per displayed frame. Push the chrome box (same world box the
    // rect was painted at) then render — timing the pair for the frame-tight gate.
    let firstFrameLogged = false;
    const tick = () => {
      rafId = 0;
      if (cancelled || !core) return;
      const t0 = performance.now();
      // 7a production chrome channel: build the per-frame chrome state (a marquee
      // over the rect's world box + one snap guide), encode it, and push it. The
      // chrome pass projects these world coords with the SAME viewport the blit
      // used → the marquee sits exactly on the painted rect's edges.
      const chrome = serializeChrome(
        buildChromeState({
          selection: null,
          hover: null,
          marquee: { startX: RECT_X, startY: RECT_Y, currentX: RECT_X + RECT_W, currentY: RECT_Y + RECT_H },
          snapLines: [{ axis: 'x', value: RECT_X, sourceId: 'rect-left' }],
          theme: 'dark',
          selectionColor: 0x0d99ffff,
          primaryColor: 0x7b61ffff,
        }),
      );
      core.setChrome(chrome);
      const frameType = core.render(performance.now(), RENDER_BUDGET_MS);
      const chromeMs = performance.now() - t0;
      global.chromeMs = chromeMs;
      global.camera = { ...camera };
      if (frameType < 0) {
        rafId = requestAnimationFrame(tick);
        return;
      }
      if (!firstFrameLogged) {
        firstFrameLogged = true;
        setStatus('ready — rect painted, chrome drawn');
      }
      setHud({ scale: camera.scale, chromeMs });
      // Partial → finish next frame. Full → keep ticking so the chrome stays
      // live + chromeMs keeps updating for the gate (cheap: blit + a few rects).
      rafId = requestAnimationFrame(tick);
    };

    const invalidate = () => {
      if (cancelled) return;
      if (rafId === 0) rafId = requestAnimationFrame(tick);
    };

    // ── Controls ──────────────────────────────────────────────────────
    const setScale = (scale: number) => {
      camera.scale = Math.max(0.05, Math.min(10, scale));
      pushViewport();
      invalidate();
    };
    const setCamera = (x: number, y: number, scale: number) => {
      camera.x = x;
      camera.y = y;
      camera.scale = Math.max(0.05, Math.min(10, scale));
      pushViewport();
      invalidate();
    };
    window.__chromeSpikeSetCamera = setCamera;

    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const factor = Math.exp(-e.deltaY * 0.001);
      setScale(camera.scale * factor);
    };

    type PanDrag = { startX: number; startY: number; camX: number; camY: number };
    let panDrag: PanDrag | null = null;
    const onPointerDown = (e: PointerEvent) => {
      if (e.button === 2 || e.button === 1 || e.button === 0) {
        panDrag = { startX: e.clientX, startY: e.clientY, camX: camera.x, camY: camera.y };
        try {
          canvas.setPointerCapture(e.pointerId);
        } catch {
          // synthetic — ignore
        }
      }
    };
    const onPointerMove = (e: PointerEvent) => {
      if (!panDrag) return;
      // Pan in world units (divide screen delta by scale), matching the tiling spike.
      camera.x = panDrag.camX + (e.clientX - panDrag.startX) / camera.scale;
      camera.y = panDrag.camY + (e.clientY - panDrag.startY) / camera.scale;
      pushViewport();
      invalidate();
    };
    const onPointerUp = (e: PointerEvent) => {
      panDrag = null;
      try {
        canvas.releasePointerCapture(e.pointerId);
      } catch {
        // ignore
      }
    };
    const onContextMenu = (e: Event) => e.preventDefault();

    // Buttons reach these through the React render below via window setters.
    (canvas as unknown as { __setScale?: (s: number) => void }).__setScale = setScale;

    void (async () => {
      try {
        const [loaded, opened] = await Promise.all([
          loadRenderCore(canvas),
          WorkspaceDoc.open({ workspaceId: 'chrome-spike', workspaceName: 'chrome-spike' }),
        ]);
        if (cancelled) {
          void opened.destroy();
          return;
        }
        core = loaded;
        doc = opened;

        const sceneGraph = opened.getPages()[0]?.sceneGraph;
        if (!sceneGraph) throw new Error('No page scene graph on the opened doc.');
        graph = sceneGraph;

        if (sceneGraph.getRootIds().length === 0) {
          await opened.atomic('Chrome spike rect', () => {
            sceneGraph.addNode(
              createNode('rect', {
                transform: { x: RECT_X, y: RECT_Y, width: RECT_W, height: RECT_H },
                fills: { fills: [solidFill({ r: 0.2, g: 0.55, b: 0.95, a: 1 })] },
              }),
            );
          });
        }
        if (cancelled) return;

        const serializer = new DeltaSerializerV2(sceneGraph, new LocalScene(sceneGraph));
        core.applyDeltas(serializer.serializeBulk());

        pushViewport();

        canvas.addEventListener('wheel', onWheel, { passive: false });
        canvas.addEventListener('pointerdown', onPointerDown);
        canvas.addEventListener('pointermove', onPointerMove);
        canvas.addEventListener('pointerup', onPointerUp);
        canvas.addEventListener('contextmenu', onContextMenu);

        global.ready = true;
        invalidate();
      } catch (err) {
        if (cancelled) return;
        const msg = err instanceof Error ? err.message : String(err);
        setError(msg);
        setStatus('error');
        console.error('[spike-chrome] load failed:', err);
      }
    })();

    return () => {
      cancelled = true;
      if (rafId) cancelAnimationFrame(rafId);
      canvas.removeEventListener('wheel', onWheel);
      canvas.removeEventListener('pointerdown', onPointerDown);
      canvas.removeEventListener('pointermove', onPointerMove);
      canvas.removeEventListener('pointerup', onPointerUp);
      canvas.removeEventListener('contextmenu', onContextMenu);
      delete window.__chromeSpike;
      delete window.__chromeSpikeSetCamera;
      void graph;
      if (doc) void doc.destroy();
    };
  });

  const zoomTo = (scale: number) => {
    // Anchor the rect's CENTER (world 480, 340) at the canvas center (device
    // 1000 × 700 / 2 at dpr 2) at every zoom so the rect + its chrome stay
    // centered on screen at any scale.
    // device = (world + t) * factor ⇒ t = device/factor - world.
    const dpr = window.__chromeSpike?.dpr ?? 1;
    const factor = scale * dpr;
    const cxDev = (1000 * dpr) / 2;
    const cyDev = (700 * dpr) / 2;
    window.__chromeSpikeSetCamera?.(cxDev / factor - 480, cyDev / factor - 340, scale);
  };
  const panBy = (dx: number, dy: number) => {
    const c = window.__chromeSpike?.camera;
    if (!c) return;
    window.__chromeSpikeSetCamera?.(c.x + dx, c.y + dy, c.scale);
  };

  return (
    <div style={{ padding: 16, fontFamily: 'monospace', background: '#fff', minHeight: '100vh' }}>
      <h1 style={{ fontSize: 16 }}>
        Chrome spike — render-core screen-space selection chrome (GATE 7)
      </h1>
      <p style={{ fontSize: 12, color: '#555' }}>
        The blue rect is painted by render-core. The selection box + 8 white/blue handles are a
        SCREEN-SPACE chrome pass drawn after the blit — handles stay constant device px at any zoom
        and track the rect through pan/zoom.
      </p>

      <div style={{ display: 'flex', gap: 8, marginBottom: 8, fontSize: 12 }}>
        <button type="button" data-zoom="0.5" onClick={() => zoomTo(0.5)}>
          zoom 0.5×
        </button>
        <button type="button" data-zoom="1" onClick={() => zoomTo(1)}>
          zoom 1×
        </button>
        <button type="button" data-zoom="4" onClick={() => zoomTo(4)}>
          zoom 4×
        </button>
        <button type="button" data-pan="right" onClick={() => panBy(120, 0)}>
          pan →
        </button>
        <button type="button" data-pan="down" onClick={() => panBy(0, 80)}>
          pan ↓
        </button>
      </div>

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

      <div id="chrome-hud" style={{ marginTop: 12, fontSize: 14, color: error ? '#c00' : '#080' }}>
        status: {status}
        {error ? ` — ${error}` : ''}
        {` — scale: ${hud.scale.toFixed(2)} — chromeMs: ${hud.chromeMs.toFixed(2)}`}
      </div>
      <p style={{ fontSize: 12, color: '#666', marginTop: 8 }}>
        Wheel = zoom · drag = pan · buttons above for deterministic zoom/pan.
      </p>
    </div>
  );
}
