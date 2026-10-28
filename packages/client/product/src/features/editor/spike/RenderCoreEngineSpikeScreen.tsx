/**
 * RenderCoreCanvasEngine validation harness.
 *
 * THROWAWAY harness. Constructs `RenderCoreCanvasEngine` (render-core
 * Skia/Rust/WASM) on a REAL `WorkspaceDoc` and renders it end-to-end — the proof
 * the capstone works as a real engine class, not hand-wired `core.*` calls like
 * the 9a integration spike. It runs the production systems and interaction
 * handlers via `createRenderCoreEngine`, drives the
 * render-core frame loop, and switches pages through the bulk re-seed handshake.
 *
 * Driven proofs (each an on-screen button + `window.__RCENGINE__` for a driver):
 *   - render the doc (the engine's render-on-demand loop paints frame one)
 *   - pan/zoom → ViewportManager → set_viewport
 *   - selection → the chrome producer pushes a selection box via set_chrome
 *   - page switch → new graph ref → serializeBulk re-seed (the 9b.4 handshake)
 *
 * The engine owns the canvas + the loop; this screen only builds the
 * CanvasStateProvider over the doc + wires the loaded render-core handle in.
 */
import { useRef, useState } from 'react';
import { useMountEffect } from '@repo/shared/react';
import { WorkspaceDoc } from '@repo/workspace';
import type { SceneGraph } from '@repo/engine/scene';
import { DEFAULT_TEXT_CREATION_PROPERTIES } from '@repo/engine/nodes';
import type { ViewportState } from '@repo/engine/geometry';
import {
  createCreationPropertiesResolver,
  type CanvasStateProvider,
  type RenderCoreCanvasEngine,
} from '@repo/renderer';
import { createRenderCoreEngine } from '../core/engine/setupEngine';
import { presenceProvider } from '../core/engine/presenceProvider';
import { buildBenchScene } from '../bench/buildBenchScene';
import {
  loadRenderCore,
  type LoadedRenderCore,
} from '@/features/editor/core/render-core/loadRenderCore';
import { bootstrapBundledFonts } from '@/features/editor/core/fonts/bootstrapBundledFonts';
import { nodeSceneTarget } from '@repo/engine/scene';
import { createSceneSelection } from '@/features/editor/core/selection/sceneSelection';

const getDefaultCreationProperties = createCreationPropertiesResolver({
  text: () => DEFAULT_TEXT_CREATION_PROPERTIES,
});

const CANVAS_W = 1200;
const CANVAS_H = 800;

interface RcEngineGlobal {
  ready: boolean;
  nodeCount: number;
  /** Driver hooks the Playwright harness pokes to exercise each scenario. */
  panZoom?: (v: Partial<ViewportState>) => void;
  selectFirst?: () => void;
  switchPage?: () => void;
}

declare global {
  interface Window {
    __RCENGINE__?: RcEngineGlobal;
  }
}

export function RenderCoreEngineSpikeScreen() {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [status, setStatus] = useState('loading…');
  const [error, setError] = useState<string | null>(null);

  useMountEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    const dpr = window.devicePixelRatio || 1;
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(CANVAS_W * dpr);
    canvas.height = Math.round(CANVAS_H * dpr);
    canvas.style.width = `${CANVAS_W}px`;
    canvas.style.height = `${CANVAS_H}px`;
    canvas.style.touchAction = 'none';
    container.appendChild(canvas);

    let cancelled = false;
    let doc: WorkspaceDoc | null = null;
    let core: LoadedRenderCore | null = null;
    let engine: RenderCoreCanvasEngine | null = null;

    // Active page state — the provider reads through these so a page switch is a
    // single graph-ref swap (the production scene-store shim's behavior).
    let activeGraph: SceneGraph | null = null;
    let activePageId = '';
    let viewport: ViewportState = { x: 0, y: 0, scale: 0.25 };
    let sceneSelection = createSceneSelection();
    const subs = new Set<() => void>();
    const fire = (): void => subs.forEach((c) => c());

    const global: RcEngineGlobal = { ready: false, nodeCount: 0 };
    window.__RCENGINE__ = global;

    /** A CanvasStateProvider over the doc's active page (throwaway, spike-scope). */
    const provider: CanvasStateProvider = {
      isEditable: () => true,
      getScene: () => ({
        nodes: activeGraph?.getAllNodes() ?? new Map(),
        rootIds: activeGraph?.getRootIds() ?? [],
      }),
      getGraph: () => activeGraph!,
      getComponentIndex: () => doc!.componentIndex,
      getSelection: () => ({
        targets: sceneSelection.targets,
        hoveredTarget: null,
        dropTargetFrameId: null,
      }),
      getViewport: () => viewport,
      getActiveTool: () => ({ activeTool: 'move', activeSubTool: 'move' }),
      getTheme: () => ({
        theme: 'dark',
        dotColor: 0x444444,
        background: 0x1e1e1e,
        selectionColor: 0x0d99ff,
        backgroundPattern: 'dots',
        canvasColor: '#1e1e1e',
      }),
      getEditingPathId: () => null,
      getPages: () =>
        doc?.getPages().map((p) => ({ id: p.id, name: p.name })) ?? [],
      getActivePageId: () => activePageId,
      getLocks: () => ({
        isEscapeLocked: () => false,
        isEnterLocked: () => false,
      }),
      addNode: () => {},
      removeNode: () => {},
      moveNode: () => {},
      reorderChildren: () => {},
      updateNode: () => {},
      updateComponent: () => {},
      updateCollectionItem: () => {},
      insertCollectionItem: () => {},
      removeCollectionItem: () => {},
      commit: (_label, fn) =>
        Promise.resolve(
          fn(doc!.getPage(activePageId)!.sceneGraph, {
            getPageIds: () => doc!.getPages().map(({ id }) => id),
            scene: (pageId) => doc!.getPage(pageId)!.sceneGraph,
          }),
        ),
      commitWithHistoryReceipt: async (_label, fn) => {
        await fn(doc!.getPage(activePageId)!.sceneGraph, {
          getPageIds: () => doc!.getPages().map(({ id }) => id),
          scene: (pageId) => doc!.getPage(pageId)!.sceneGraph,
        });
        return { amend: ({ apply }) => apply() };
      },
      commitEditIntents: async () => undefined,
      commitEphemeral: (fn) => fn(),
      select: (targets) => {
        sceneSelection = createSceneSelection(targets);
        fire();
      },
      deselect: () => {},
      toggleSelect: () => {},
      clearSelection: () => {
        sceneSelection = createSceneSelection();
        fire();
      },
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
      setLock: () => {},
      clearLock: () => {},
      tryReleaseLock: () => {},
      tryReleaseLocks: () => {},
      setEditingPathId: () => {},
      getEditingState: () => ({
        nodeId: null,
        cursorPos: 0,
        selectionStart: null,
        selectionEnd: null,
      }),
      getCreationProperties: getDefaultCreationProperties,
      enterEditing: () => {},
      exitEditing: () => {},
      updateEditingCursor: () => {},
      createComponentFromSelection: () => {},
      createInstance: () => null,
      removeComponent: () => {},
      toggleAutoLayoutOnSelection: () => {},
      nudgeSelection: () => {},
      subscribe: (cb) => {
        subs.add(cb);
        return () => subs.delete(cb);
      },
      getTokenStore: () => null,
    };

    void (async () => {
      try {
        const [loaded, opened] = await Promise.all([
          loadRenderCore(canvas, {
            onContextRestored: (reinitOk) => {
              if (reinitOk) engine?.reapplyAfterRestore();
            },
          }),
          WorkspaceDoc.open({
            workspaceId: 'rcengine-spike',
            workspaceName: 'rcengine-spike',
          }),
          bootstrapBundledFonts(),
        ]);
        if (cancelled) {
          void opened.destroy();
          loaded.teardown();
          return;
        }
        core = loaded;
        doc = opened;

        const page1 = opened.getPages()[0];
        if (!page1) throw new Error('No first page.');
        if (page1.sceneGraph.getRootIds().length === 0) {
          await opened.atomic('mixed-1k', () =>
            buildBenchScene(page1.sceneGraph, 'mixed-1k'),
          );
        }
        // A second page (with instances) for the page-switch handshake proof —
        // also exercises render-core's variant-snapshot instance path.
        const page2Id = opened.addPage('Page 2');
        const page2 = opened.getPage(page2Id);
        if (page2 && page2.sceneGraph.getRootIds().length === 0) {
          await opened.atomic('instances-1k', () =>
            buildBenchScene(page2.sceneGraph, 'instances-1k'),
          );
        }
        if (cancelled) return;

        activeGraph = page1.sceneGraph;
        activePageId = page1.id;

        // Construct + initialize the engine with the production systems/handlers,
        // driving render-core. `createRenderCoreEngine` wires the viewport sink
        // + the Skia eyedropper.
        engine = createRenderCoreEngine(loaded, canvas);
        engine.init(container, provider, presenceProvider);

        global.nodeCount = activeGraph.getAllNodes().size;
        global.panZoom = (v) => provider.setViewport(v);
        global.selectFirst = () => {
          const first = activeGraph?.getRootIds()[0];
          if (first) provider.select([nodeSceneTarget(first)]);
        };
        global.switchPage = () => {
          const next = opened.getPage(page2Id!);
          if (!next) return;
          activeGraph = next.sceneGraph;
          activePageId = page2Id;
          // Fire a store change → the engine polls a new graph ref → bulk re-seed.
          fire();
          engine?.markDirty();
        };
        global.ready = true;
        setStatus(
          `ready — ${global.nodeCount} nodes (mixed-1k); page2=${page2Id} (flat-100)`,
        );
      } catch (err) {
        if (cancelled) return;
        const msg = err instanceof Error ? err.message : String(err);
        setError(msg);
        setStatus('error');
        console.error('[rcengine] init failed:', err);
      }
    })();

    return () => {
      cancelled = true;
      engine?.destroy();
      core?.teardown();
      delete window.__RCENGINE__;
      if (doc) void doc.destroy();
      canvas.remove();
    };
  });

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
        RenderCoreCanvasEngine spike — engine on a real doc
      </h1>
      <p style={{ fontSize: 12, color: '#555' }}>
        The render-core engine running the production systems and interaction
        handlers, driving the frame loop end-to-end over a real{' '}
        <b>WorkspaceDoc</b>.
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
          data-run='pan'
          onClick={() =>
            window.__RCENGINE__?.panZoom?.({ x: -200, y: -100, scale: 0.5 })
          }
        >
          pan/zoom
        </button>
        <button
          type='button'
          data-run='select'
          onClick={() => window.__RCENGINE__?.selectFirst?.()}
        >
          select first
        </button>
        <button
          type='button'
          data-run='switch'
          onClick={() => window.__RCENGINE__?.switchPage?.()}
        >
          switch page
        </button>
      </div>
      <div
        ref={containerRef}
        style={{ width: CANVAS_W, height: CANVAS_H, border: '1px solid #ccc' }}
      />
      <div
        style={{ marginTop: 12, fontSize: 13, color: error ? '#c00' : '#080' }}
      >
        status: {status}
        {error ? ` — ${error}` : ''}
      </div>
    </div>
  );
}
