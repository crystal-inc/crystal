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

function ActiveTextEditor({ nodeId }: { nodeId: string }) {
  console.log('[text-overlay] ActiveTextEditor render', { nodeId });
  const hostRef = useRef<HTMLDivElement>(null);

  // Diagnostic: log when this component instance mounts/unmounts (host div
  // connect/disconnect). Fires once per ActiveTextEditor mount — if the host
  // div is re-created rather than reused, we'll see a disconnect + connect pair.
  useEffect(() => {
    console.log('[text-overlay] host div connected', { tag: hostRef.current?.tagName, hasContenteditable: !!hostRef.current?.querySelector('[contenteditable]') });
    return () => console.log('[text-overlay] host div disconnected');
  }, []);

  const node = useSceneNode(nodeId);
  const x = useViewportStore((s) => s.x);
  const y = useViewportStore((s) => s.y);
  const scale = useViewportStore((s) => s.scale);
  const viewport: ViewportState = { x, y, scale };
  const { mount, unmount } = useTextEditMode();
  const [rect, setRect] = useState<ScreenRect | null>(null);

  // Mount PM EditorView on first render, after the host div is in the DOM.
  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;

    const currentNode = requireGraph().getNode(nodeId);
    const fragment = currentNode?.components.text?.doc ?? null;
    console.log('[text-overlay] mount effect fired', { nodeId, hasHost: !!host, hasTextComp: !!currentNode?.components.text, fragmentRef: fragment });
    if (!currentNode?.components.text) return;

    const preset = getDefaultTextPreset();

    const onExit = () => {
      useEditingStore.getState().exitEditing();
    };

    console.log('[text-overlay] calling mount', { nodeId });
    mount(nodeId, host, fragment!, preset, onExit);

    return () => {
      console.log('[text-overlay] unmount cleanup fired', { phase: 'unmount cleanup fired', nodeId });
      unmount();
    };
    // Only remount when the nodeId changes — viewport/node changes reposition
    // the host div but the editor itself stays mounted.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [nodeId]);

  // Update screen position whenever the node or viewport changes.
  useEffect(() => {
    console.log('[text-overlay] position effect run', { nodeId, hasNode: !!node, x, y, scale });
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

  // Only mount for text nodes — other edit states (path editing, etc.) must
  // not trigger the PM overlay.
  if (!node?.components.text) return null;

  return (
    <>
      {/* Full-screen click-outside catcher behind the editor host */}
      <div
        style={{
          position: 'absolute',
          inset: 0,
          zIndex: 49,
          pointerEvents: 'auto',
        }}
        onPointerDown={() => {
          console.log('[text-overlay] click-outside catcher pointerdown — calling exitEditing');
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
