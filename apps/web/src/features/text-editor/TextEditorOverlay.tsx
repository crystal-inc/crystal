import { useRef, useEffect } from 'react';
import { useEditingStore } from '@/features/editor/core/stores/editing';
import { useSceneNode, requireGraph } from '@/features/editor/core/stores/scene';
import { useViewportStore } from '@/features/editor/core/stores/viewport';
import { getWorldTransform } from '@repo/engine/geometry';
import { DEFAULT_TEXT_PRESET } from '@repo/engine/nodes';
import { getCurrentDoc } from '@/features/editor/core/engine/currentDoc';
import { useTextEditMode } from './editMode';
import type { ViewportState } from '@repo/engine/geometry';

// ---------------------------------------------------------------------------
// Utility
// ---------------------------------------------------------------------------

/**
 * Convert a world-space point to canvas-relative screen pixels using the
 * current viewport (pan/zoom).
 *
 * Inverse of screenToWorld: screenX = worldX * scale + x
 */
function worldToScreen(worldX: number, worldY: number, viewport: ViewportState) {
  return {
    screenX: worldX * viewport.scale + viewport.x,
    screenY: worldY * viewport.scale + viewport.y,
  };
}

interface ScreenRect {
  left: number;
  top: number;
  /** Native (pre-scale) width — CSS transform applies viewport.scale visually. */
  width: number;
  /** Native (pre-scale) height — CSS transform applies viewport.scale visually. */
  height: number;
  rotation: number;
  scale: number;
}

function computeNodeScreenRect(nodeId: string, viewport: ViewportState): ScreenRect | null {
  try {
    const graph = requireGraph();
    const node = graph.getNode(nodeId);
    if (!node?.components.text) return null;
    const wt = getWorldTransform(graph, nodeId);
    const { screenX, screenY } = worldToScreen(wt.x, wt.y, viewport);
    // Keep width / height in NATIVE coords. The host applies viewport.scale
    // via CSS transform so the entire DOM subtree (font, glyphs, layout)
    // scales together with the PixiJS canvas — that's what makes PM's
    // `coordsAtPos` align with the canvas-painted glyphs at any zoom.
    return {
      left: screenX,
      top: screenY,
      width: node.components.transform.width,
      height: node.components.transform.height,
      rotation: wt.rotation,
      scale: viewport.scale,
    };
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------------------
// Inner overlay (mounts when a text node enters editing)
// ---------------------------------------------------------------------------

function ActiveTextEditor({ nodeId }: { nodeId: string }) {
  const hostRef = useRef<HTMLDivElement>(null);

  // Subscribe to this node — drives re-renders (and rect recomputation below)
  // on any transform change. Also used by the mount effect below in place of
  // an imperative `requireGraph()` lookup: `requireGraph` THROWS when no
  // SceneGraph is mounted, but `enterEditing` can race the bootstrap and
  // populate `nodeId` while the graph is still attaching — `useSceneNode`
  // returns `undefined` in that window and we bail cleanly.
  const node = useSceneNode(nodeId);
  const x = useViewportStore((s) => s.x);
  const y = useViewportStore((s) => s.y);
  const scale = useViewportStore((s) => s.scale);

  const viewport: ViewportState = { x, y, scale };
  const { mount, unmount } = useTextEditMode();

  // Has the node's text component arrived? Drives the mount effect's
  // "is the graph ready?" gate — depending on `node` directly would re-mount
  // PM on every transform change, depending on just `nodeId` would miss the
  // pre-bootstrap → bootstrapped transition.
  const hasTextComponent = node?.components.text !== undefined;

  // Mount PM EditorView on first render, after the host div is in the DOM.
  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;

    // Read from the reactive useSceneNode subscription above rather than
    // imperatively calling requireGraph() — the latter throws when called
    // before scene-graph bootstrap completes, which crashes the overlay.
    const textComponent = node?.components.text;
    if (!textComponent) return;
    const fragment = textComponent.doc;

    const preset = DEFAULT_TEXT_PRESET;
    const autoResize = textComponent.autoResize;

    const onExit = () => {
      useEditingStore.getState().exitEditing();
    };
    const doc = getCurrentDoc();
    const onUndo = () => {
      doc?.undo.undo();
    };
    const onRedo = () => {
      doc?.undo.redo();
    };

    // Yjs-driven re-mount (undo/redo restoring editing, or a future remote
    // multiplayer peer's edit) must NOT dispatch AllSelection — yUndoBridge
    // restores the typing-time caret from its stamped RelativePosition meta,
    // and stomping AllSelection here would override that restore. User-driven
    // entries (text tool, double-click) get the default 'all' behaviour so
    // the first keystroke replaces existing content.
    const initialSelection: 'all' | 'preserve' =
      useEditingStore.getState().lastEntrySource === 'yjs' ? 'preserve' : 'all';

    mount(nodeId, host, fragment, preset, autoResize, onExit, onUndo, onRedo, doc?.undo.manager ?? null, initialSelection);

    return () => {
      unmount();
    };
    // Only remount when the nodeId changes, or when the text component first
    // arrives (handles the pre-bootstrap race where `enterEditing` lands a
    // nodeId before the SceneGraph attaches). Transform / mark mutations
    // re-render the component but do NOT re-fire this effect because we
    // depend on the boolean `hasTextComponent`, not on `node` itself.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [nodeId, hasTextComponent]);

  // Direct computation — no useState/useEffect needed. The component already
  // re-renders when nodeId, the subscribed node (via useSceneNode above), or
  // viewport (x/y/scale) changes; computing rect inline produces the same
  // result without the extra render cycle the useState path forces.
  const rect = computeNodeScreenRect(nodeId, viewport);

  // The host div must always be rendered (even if position is unknown) so
  // the ref is set before the mount effect runs. We hide it until positioned.
  //
  // Combine viewport.scale + rotation into a single CSS transform with origin
  // 0,0. Scale FIRST then rotate, mirroring the PixiJS container order
  // (scale-then-rotate around top-left). With native width/height + visual
  // scaling via transform, the entire PM editable subtree (font glyphs,
  // marks' inline CSS, line wrap) scales together with the canvas, so
  // coordsAtPos / Range.getClientRects line up with the painted glyphs at
  // any zoom level.
  // `touchAction: 'none'` declaratively yields touch gestures to our pointer
  // handlers (selectionDecorationPlugin's pointerdown). Without it, browser
  // scroll/pinch fires `pointercancel` mid-drag and kills the selection.
  const style: React.CSSProperties = rect
    ? {
        position: 'absolute',
        left: rect.left,
        top: rect.top,
        width: rect.width,
        height: rect.height,
        pointerEvents: 'auto',
        touchAction: 'none',
        background: 'transparent',
        zIndex: 50,
        transform: `scale(${rect.scale})${rect.rotation !== 0 ? ` rotate(${rect.rotation}deg)` : ''}`,
        transformOrigin: '0 0',
      }
    : {
        position: 'absolute',
        left: 0,
        top: 0,
        width: 0,
        height: 0,
        overflow: 'hidden',
        pointerEvents: 'none',
        touchAction: 'none',
        zIndex: 50,
      };

  return <div ref={hostRef} style={style} />;
}

// ---------------------------------------------------------------------------
// Root overlay (always rendered, gated on editing state)
// ---------------------------------------------------------------------------

/**
 * Inner gate — only rendered when nodeId is a non-null string, so
 * useSceneNode is never subscribed to the empty-string sentinel.
 */
function TextEditorOverlayInner({ nodeId }: { nodeId: string }) {
  const node = useSceneNode(nodeId);

  // Track when the catcher was first rendered so we can ignore pointer events
  // that arrive in the first ~100ms — those are almost always a residue from
  // the canvas click that triggered text-edit mode (event replay through
  // React's delegation onto the newly-mounted catcher).
  const mountTimeRef = useRef<number>(Date.now());

  // Only mount for text nodes — other edit states (path editing, etc.) must
  // not trigger the PM overlay.
  if (!node?.components.text) return null;

  return (
    <>
      {/* Click-outside catcher. Covers the canvas wrapper (which extends
          full-width because side panels are `position: fixed`, out of flow),
          but z-index intentionally LOWER than side panels (z-40) and the
          toolbar (z-50) so clicks on those widgets do NOT pass through the
          catcher. Only canvas-area clicks should exit text-editing — every
          other surface (panels, toolbar, ModeSwitcher) is allowed to focus
          its own inputs while the edit session stays alive. The ActiveTextEditor
          host (z-50) still sits above this so clicks on the edited text
          itself reach the PM contenteditable. */}
      <div
        style={{
          position: 'absolute',
          inset: 0,
          zIndex: 39,
          pointerEvents: 'auto',
        }}
        onPointerDown={() => {
          const sinceMount = Date.now() - mountTimeRef.current;
          if (sinceMount < 100) {
            return;
          }
          useEditingStore.getState().exitEditing();
        }}
      />
      <ActiveTextEditor nodeId={nodeId} />
    </>
  );
}

export function TextEditorOverlay() {
  const nodeId = useEditingStore((s) => s.nodeId);

  if (!nodeId) return null;

  return <TextEditorOverlayInner nodeId={nodeId} />;
}
