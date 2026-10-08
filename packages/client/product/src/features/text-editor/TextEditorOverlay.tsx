import { useRef, useState, useSyncExternalStore } from 'react';
import {
  getWorkspaceEditAuthority,
  isWorkspaceEditable,
} from '@/features/editor/core/workspace/workspaceEditAuthority';
import { useMountEffect } from '@repo/shared/react';
import { useEditingStore } from '@/features/editor/core/stores/editing';
import {
  useSceneNode,
  requireGraph,
} from '@/features/editor/core/stores/scene';
import { useViewportStore } from '@/features/editor/core/stores/viewport';
import { getWorldTransform } from '@repo/engine/geometry';
import {
  DEFAULT_TEXT_PRESET,
  type TextCreationProperties,
} from '@repo/engine/nodes';
import { getCurrentDoc } from '@/features/editor/core/engine/currentDoc';
import { useTextEditMode } from './editMode';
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
): ScreenRect | null {
  try {
    const graph = requireGraph();
    const node = graph.getNode(nodeId);
    if (!node?.components.text) return null;
    const wt = getWorldTransform(graph, nodeId);
    const { screenX, screenY } = worldToScreen(wt.x, wt.y, viewport);
    // Keep width / height in NATIVE coords. The host applies viewport.scale
    // via CSS transform so the entire DOM subtree (font, glyphs, layout)
    // scales together with the render-core canvas — that's what makes PM's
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
  const node = useSceneNode(nodeId);
  const x = useViewportStore((s) => s.x);
  const y = useViewportStore((s) => s.y);
  const scale = useViewportStore((s) => s.scale);

  const viewport: ViewportState = { x, y, scale };
  const { mount, unmount } = useTextEditMode();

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
      useEditingStore.getState().consumeTextCreationProperties(nodeId);
    initialTextCreationPropertiesRef.current = initialTextCreationProperties;
    const entrySelection =
      entrySelectionRef.current ??
      useEditingStore.getState().consumeTextEntrySelection(nodeId);
    entrySelectionRef.current = entrySelection;

    const onExit = () => {
      useEditingStore.getState().exitEditing();
    };
    const doc = getCurrentDoc();
    const onUndo = () => {
      doc?.undo.undo();
      queueMicrotask(captureActiveTextCreationProperties);
    };
    const onRedo = () => {
      doc?.undo.redo();
      queueMicrotask(captureActiveTextCreationProperties);
    };

    // Yjs-driven re-mount (undo/redo restoring editing, or a future remote
    // multiplayer peer's edit) must NOT dispatch AllSelection — yUndoBridge
    // restores the typing-time caret from its stamped RelativePosition meta,
    // and stomping AllSelection here would override that restore. User-driven
    // entries (text tool, double-click) get the default 'all' behaviour so
    // the first keystroke replaces existing content.
    const entrySource =
      useEditingStore.getState().lastEntrySource === 'yjs' ? 'yjs' : 'user';

    mount({
      nodeId,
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
  const rect = computeNodeScreenRect(nodeId, viewport);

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
  const style: React.CSSProperties = rect
    ? {
        position: 'fixed',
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
        position: 'fixed',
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
  const doc = getCurrentDoc();
  const editable = useSyncExternalStore(
    (listener) =>
      doc
        ? (getWorkspaceEditAuthority(doc)?.subscribe(listener) ??
          (() => undefined))
        : () => undefined,
    () => isWorkspaceEditable(doc),
  );
  const node = useSceneNode(nodeId);

  // Track when the catcher was first rendered so we can ignore pointer events
  // that arrive in the first ~100ms — those are almost always a residue from
  // the canvas click that triggered text-edit mode (event replay through
  // React's delegation onto the newly-mounted catcher).
  // Lazy state initializer (runs once at mount) keeps the impure `Date.now()`
  // out of the render body — the value is the mount timestamp, stable after.
  const [mountTime] = useState(() => Date.now());

  // Only mount for text nodes — other edit states (path editing, etc.) must
  // not trigger the PM overlay.
  if (!node?.components.text || !editable) return null;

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
          useEditingStore.getState().exitEditing();
        }}
      />
      <ActiveTextEditor key={nodeId} nodeId={nodeId} />
    </>
  );
}

export function TextEditorOverlay() {
  const nodeId = useEditingStore((s) => s.nodeId);

  if (!nodeId) return null;

  return <TextEditorOverlayInner nodeId={nodeId} />;
}
