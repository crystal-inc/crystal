import { useRef, useEffect, useState } from 'react';
import { useEditingStore } from '@/features/editor/core/stores/editing';
import { useSceneNode, requireGraph } from '@/features/editor/core/stores/scene';
import { useViewportStore } from '@/features/editor/core/stores/viewport';
import { getWorldTransform } from '@repo/engine/geometry';
import { getDefaultTextPreset } from '@repo/engine/nodes';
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
  width: number;
  height: number;
  rotation: number;
}

function computeNodeScreenRect(nodeId: string, viewport: ViewportState): ScreenRect | null {
  try {
    const graph = requireGraph();
    const node = graph.getNode(nodeId);
    if (!node?.components.text) return null;
    const wt = getWorldTransform(graph, nodeId);
    const { screenX, screenY } = worldToScreen(wt.x, wt.y, viewport);
    const w = node.components.transform.width * viewport.scale;
    const h = node.components.transform.height * viewport.scale;
    return { left: screenX, top: screenY, width: w, height: h, rotation: wt.rotation };
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------------------
// Inner overlay (mounts when a text node enters editing)
// ---------------------------------------------------------------------------

// Generation counter so we can correlate which ActiveTextEditor instance
// fired which log entry in cases of remount.
let activeEditorGen = 0;

function ActiveTextEditor({ nodeId }: { nodeId: string }) {
  const hostRef = useRef<HTMLDivElement>(null);
  const genRef = useRef<number>(0);
  if (genRef.current === 0) {
    activeEditorGen++;
    genRef.current = activeEditorGen;
  }
  const gen = genRef.current;

  const node = useSceneNode(nodeId);
  const x = useViewportStore((s) => s.x);
  const y = useViewportStore((s) => s.y);
  const scale = useViewportStore((s) => s.scale);

  // Track which prop/state changed across renders so we can identify what
  // is driving re-renders during the post-mount window (when focus is fragile).
  const prevTraced = useRef<{ nodeId: string; node: typeof node; x: number; y: number; scale: number } | null>(null);
  const triggers: string[] = [];
  if (prevTraced.current === null) {
    triggers.push('initial');
  } else {
    if (prevTraced.current.nodeId !== nodeId) triggers.push('nodeId');
    if (prevTraced.current.node !== node) triggers.push('node-ref');
    if (prevTraced.current.x !== x) triggers.push('viewport.x');
    if (prevTraced.current.y !== y) triggers.push('viewport.y');
    if (prevTraced.current.scale !== scale) triggers.push('viewport.scale');
    if (triggers.length === 0) triggers.push('none-detected');
  }
  prevTraced.current = { nodeId, node, x, y, scale };
  console.log('[text-overlay] ActiveTextEditor render', { gen, nodeId, triggers });

  // Diagnostic: log when this component instance mounts/unmounts (host div
  // connect/disconnect). Fires once per ActiveTextEditor mount — if the host
  // div is re-created rather than reused, we'll see a disconnect + connect pair.
  useEffect(() => {
    console.log('[text-overlay] host div connected', {
      gen,
      hostTag: hostRef.current?.tagName,
      hostSize: hostRef.current && { w: hostRef.current.offsetWidth, h: hostRef.current.offsetHeight },
      hasContenteditable: !!hostRef.current?.querySelector('[contenteditable]'),
    });
    return () => console.log('[text-overlay] host div disconnected', { gen });
  }, [gen]);

  const viewport: ViewportState = { x, y, scale };
  const { mount, unmount } = useTextEditMode();
  const [rect, setRect] = useState<ScreenRect | null>(null);

  // Mount PM EditorView on first render, after the host div is in the DOM.
  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;

    const currentNode = requireGraph().getNode(nodeId);
    const fragment = currentNode?.components.text?.doc ?? null;
    console.log('[text-overlay] mount effect fired', { gen, nodeId, hasHost: !!host, hasTextComp: !!currentNode?.components.text, fragmentRef: fragment });
    if (!currentNode?.components.text) return;

    const preset = getDefaultTextPreset();

    const onExit = () => {
      useEditingStore.getState().exitEditing();
    };

    console.log('[text-overlay] calling mount', { gen, nodeId });
    mount(nodeId, host, fragment!, preset, onExit);

    return () => {
      console.log('[text-overlay] unmount cleanup fired', { gen, phase: 'unmount cleanup fired', nodeId });
      unmount();
    };
    // Only remount when the nodeId changes — viewport/node changes reposition
    // the host div but the editor itself stays mounted.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [nodeId]);

  // Update screen position whenever the node or viewport changes. Logs which
  // specific dep flipped this render so we can spot pointless re-runs.
  const prevDeps = useRef<{ nodeId: string; node: typeof node; x: number; y: number; scale: number } | null>(null);
  useEffect(() => {
    const changedDeps: string[] = [];
    if (prevDeps.current === null) {
      changedDeps.push('initial');
    } else {
      if (prevDeps.current.nodeId !== nodeId) changedDeps.push('nodeId');
      if (prevDeps.current.node !== node) changedDeps.push('node-ref');
      if (prevDeps.current.x !== x) changedDeps.push('viewport.x');
      if (prevDeps.current.y !== y) changedDeps.push('viewport.y');
      if (prevDeps.current.scale !== scale) changedDeps.push('viewport.scale');
    }
    prevDeps.current = { nodeId, node, x, y, scale };
    console.log('[text-overlay] position effect run', { gen, nodeId, changedDeps });
    setRect(computeNodeScreenRect(nodeId, viewport));
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [nodeId, node, x, y, scale]);

  // The host div must always be rendered (even if position is unknown) so
  // the ref is set before the mount effect runs. We hide it until positioned.
  const style: React.CSSProperties = rect
    ? {
        position: 'absolute',
        left: rect.left,
        top: rect.top,
        width: rect.width,
        height: rect.height,
        pointerEvents: 'auto',
        overflow: 'hidden',
        background: 'transparent',
        zIndex: 50,
        ...(rect.rotation !== 0 && {
          transform: `rotate(${rect.rotation}deg)`,
          transformOrigin: '0 0',
        }),
      }
    : {
        position: 'absolute',
        left: 0,
        top: 0,
        width: 0,
        height: 0,
        overflow: 'hidden',
        pointerEvents: 'none',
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
  console.log('[text-overlay] TextEditorOverlayInner render', { nodeId, hasNode: !!node, hasTextComp: !!node?.components.text });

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
        onPointerDown={(e) => {
          const sinceMount = Date.now() - mountTimeRef.current;
          console.log('[text-overlay] catcher pointerdown DETAILS', {
            pointerType: e.pointerType,
            isPrimary: e.isPrimary,
            pointerId: e.pointerId,
            button: e.button,
            buttons: e.buttons,
            clientX: e.clientX,
            clientY: e.clientY,
            target: (e.target as HTMLElement)?.tagName,
            currentTarget: (e.currentTarget as HTMLElement)?.tagName,
            isTrusted: e.isTrusted,
            timeStamp: e.timeStamp,
            sinceMount,
          });
          if (sinceMount < 100) {
            console.log('[text-overlay] catcher pointerdown IGNORED (within mount grace)', { sinceMount });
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
  console.log('[text-overlay] TextEditorOverlay render', { nodeId });

  if (!nodeId) return null;

  return <TextEditorOverlayInner nodeId={nodeId} />;
}
