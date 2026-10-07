import { useRef, useState, useSyncExternalStore } from 'react';
import { useStore } from 'zustand';
import { useOptionalCanvasSession } from '@/features/editor/core/workspace/CanvasSessionContext';
import { mainCanvasViewState } from '@/features/editor/core/engine/canvasStateBinding';
import type { SceneGraph } from '@repo/engine/scene';
import { useMountEffect } from '@repo/shared/react';
import { useEditingStore } from '@/features/editor/core/stores/editing';
import { getWorldTransform } from '@repo/engine/geometry';
import {
  DEFAULT_TEXT_PRESET,
  type TextCreationProperties,
} from '@repo/engine/nodes';
import { getCurrentDoc } from '@/features/editor/core/engine/currentDoc';
import { useTextEditMode, createTextEditMode } from './editMode';
import type { ViewportState } from '@repo/engine/geometry';
import { captureActiveTextCreationProperties } from '@/features/editor/core/text-creation-properties/captureCurrentTextCreationProperties';
import type { TextEditingEntrySelection } from '@repo/renderer';

// ---------------------------------------------------------------------------
// Utility
// ---------------------------------------------------------------------------

/**
 * Convert a world-space point to canvas-relative screen pixels using the
 * current viewport (pan/zoom).
 *
 * Inverse of screenToWorld: screenX = worldX * scale + x
 */
function worldToScreen(
  worldX: number,
  worldY: number,
  viewport: ViewportState,
) {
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

function computeNodeScreenRect(
  nodeId: string,
  viewport: ViewportState,
  graph: SceneGraph | null,
  origin: { x: number; y: number },
): ScreenRect | null {
  try {
    if (!graph) return null;
    const node = graph.getNode(nodeId);
    if (!node?.components.text) return null;
    const wt = getWorldTransform(graph, nodeId);
    const { screenX, screenY } = worldToScreen(wt.x, wt.y, viewport);
    // Keep width / height in NATIVE coords. The host applies viewport.scale
    // via CSS transform so the entire DOM subtree (font, glyphs, layout)
    // scales together with the render-core canvas — that's what makes PM's
    // `coordsAtPos` align with the canvas-painted glyphs at any zoom.
    return {
      left: screenX + origin.x,
      top: screenY + origin.y,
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
  // Keep the one-shot handoff stable across React Strict Mode's
  // setup → cleanup → setup effect replay. The first setup consumes the
  // node-keyed snapshot from the store; the ref lets the replay mount the
  // replacement EditorView with the exact same creation-time values.
  const initialTextCreationPropertiesRef = useRef<
    TextCreationProperties | undefined
  >(undefined);
  const entrySelectionRef = useRef<TextEditingEntrySelection | undefined>(
    undefined,
  );

  // Subscribe to this node — drives re-renders (and rect recomputation below)
  // on any transform change. Also used by the mount effect below in place of
  // an imperative `requireGraph()` lookup: `requireGraph` THROWS when no
  // SceneGraph is mounted, but `enterEditing` can race the bootstrap and
  // populate `nodeId` while the graph is still attaching — `useSceneNode`
  // returns `undefined` in that window and we bail cleanly.
  const node = useCanvasTextNode(nodeId);
  const session = useOptionalCanvasSession();
  const ports = session?.binding.state ?? mainCanvasViewState;
  const editing = ports.editing;
  const x = useStore(ports.viewport, (s) => s.x);
  const y = useStore(ports.viewport, (s) => s.y);
  const scale = useStore(ports.viewport, (s) => s.scale);

  const viewport: ViewportState = { x, y, scale };
  const [ownedMode] = useState(() =>
    session?.main === false
      ? createTextEditMode(session.captureTextProperties)
      : useTextEditMode,
  );
  const { mount, unmount } = useStore(ownedMode);

  // Mount the PM EditorView once per mount, after the host div is in the DOM.
  // This component is KEYED by `nodeId` at the call site and its parent only
  // renders it once the text component exists — so a new nodeId (or the
  // pre-bootstrap → bootstrapped transition) remounts it and re-runs this mount,
  // WITHOUT an effect that depends on `node` (which would re-fire on every
  // transform mutation).
  useMountEffect(() => {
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
    const initialTextCreationProperties =
      initialTextCreationPropertiesRef.current ??
      editing.getState().consumeTextCreationProperties(nodeId);
    initialTextCreationPropertiesRef.current = initialTextCreationProperties;
    const entrySelection =
      entrySelectionRef.current ??
      editing.getState().consumeTextEntrySelection(nodeId);
    entrySelectionRef.current = entrySelection;

    const onExit = () => {
      editing.getState().exitEditing();
    };
    const doc = session?.document ?? getCurrentDoc();
    const onUndo = () => {
      doc?.undo.undo();
      queueMicrotask(
        session?.captureTextProperties ?? captureActiveTextCreationProperties,
      );
    };
    const onRedo = () => {
      doc?.undo.redo();
      queueMicrotask(
        session?.captureTextProperties ?? captureActiveTextCreationProperties,
      );
    };

    // Yjs-driven re-mount (undo/redo restoring editing, or a future remote
    // multiplayer peer's edit) must NOT dispatch AllSelection — yUndoBridge
    // restores the typing-time caret from its stamped RelativePosition meta,
    // and stomping AllSelection here would override that restore. User-driven
    // entries (text tool, double-click) get the default 'all' behaviour so
    // the first keystroke replaces existing content.
    const entrySource =
      editing.getState().lastEntrySource === 'yjs' ? 'yjs' : 'user';

    mount({
      nodeId,
      ...(session
        ? {
            canvasContext: {
              getEffectiveNode: (id) =>
                session.getLocalScene()?.getEffectiveNode(id) ??
                session.binding.getGraph().getNode(id),
              subscribeNode: (id, listener) => {
                const offGraph = session.binding
                  .getGraph()
                  .subscribeNode(id, listener);
                const offScene = session
                  .getLocalScene()
                  ?.subscribe((change) => {
                    if (change.affectedIds.includes(id)) listener();
                  });
                return () => {
                  offGraph();
                  offScene?.();
                };
              },
              getLayoutSnapshot: session.getTextLayoutSnapshot,
              editing: editing.getState(),
              captureProperties: session.captureTextProperties,
            },
          }
        : {}),
      hostElement: host,
      fragment,
      preset,
      initialTextCreationProperties,
      entrySelection,
      autoResize,
      onExit,
      onUndo,
      onRedo,
      undoManager: doc?.undo.manager ?? null,
      entrySource,
    });

    return () => {
      unmount();
    };
  });

  // Direct computation — no useState/useEffect needed. The component already
  // re-renders when nodeId, the subscribed node (via useSceneNode above), or
  // viewport (x/y/scale) changes; computing rect inline produces the same
  // result without the extra render cycle the useState path forces.
  const originX = useStore(ports.viewportSize, (state) => state.originX);
  const originY = useStore(ports.viewportSize, (state) => state.originY);
  const origin = { x: originX, y: originY };
  const rect = computeNodeScreenRect(
    nodeId,
    viewport,
    ports.scene.getState().graph,
    origin,
  );

  // The host div must always be rendered (even if position is unknown) so
  // the ref is set before the mount effect runs. We hide it until positioned.
  //
  // Combine viewport.scale + rotation into a single CSS transform with origin
  // 0,0. Scale first then rotate, matching the canvas transform order
  // (scale-then-rotate around top-left). With native width/height + visual
  // scaling via transform, the entire PM editable subtree (font glyphs,
  // marks' inline CSS, line wrap) scales together with the canvas, so
  // coordsAtPos / Range.getClientRects line up with the painted glyphs at
  // any zoom level.
  // `touchAction: 'none'` declaratively yields touch gestures to our pointer
  // handlers (selectionDecorationPlugin's pointerdown). Without it, browser
  // scroll/pinch fires `pointercancel` mid-drag and kills the selection.
  // Session PM uses its positioned canvas root as the containing block. Keep
  // its transform in CSS pixels and remove the viewport origin exactly once;
  // the root clips both paint and fresh pointer input to this view. Standalone
  // compatibility callers still position against the viewport.
  const style: React.CSSProperties = rect
    ? {
        position: session ? 'absolute' : 'fixed',
        left: rect.left - (session ? originX : 0),
        top: rect.top - (session ? originY : 0),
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
        position: session ? 'absolute' : 'fixed',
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
  const session = useOptionalCanvasSession();
  const editing = session?.binding.state.editing ?? useEditingStore;
  const node = useCanvasTextNode(nodeId);

  // Track when the catcher was first rendered so we can ignore pointer events
  // that arrive in the first ~100ms — those are almost always a residue from
  // the canvas click that triggered text-edit mode (event replay through
  // React's delegation onto the newly-mounted catcher).
  // Lazy state initializer (runs once at mount) keeps the impure `Date.now()`
  // out of the render body — the value is the mount timestamp, stable after.
  const [mountTime] = useState(() => Date.now());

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
          other surface (panels, toolbar, ThemeSwitcher) is allowed to focus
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
          const sinceMount = Date.now() - mountTime;
          if (sinceMount < 100) {
            return;
          }
          editing.getState().exitEditing();
        }}
      />
      <ActiveTextEditor key={nodeId} nodeId={nodeId} />
    </>
  );
}

export function TextEditorOverlay() {
  const session = useOptionalCanvasSession();
  const nodeId = useStore(
    session?.binding.state.editing ?? useEditingStore,
    (s) => s.nodeId,
  );

  if (!nodeId) return null;

  return <TextEditorOverlayInner nodeId={nodeId} />;
}

function useCanvasTextNode(nodeId: string) {
  const session = useOptionalCanvasSession();
  const graph = useStore(
    session?.binding.state.scene ?? mainCanvasViewState.scene,
    (s) => s.graph,
  );
  return useSyncExternalStore(
    (listener) => graph?.subscribeNode(nodeId, listener) ?? (() => {}),
    () => graph?.getNode(nodeId),
  );
}
