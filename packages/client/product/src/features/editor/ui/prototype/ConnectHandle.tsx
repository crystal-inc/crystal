import { useCallback, useState, useSyncExternalStore } from 'react';
import type { Bounds, Point } from '@repo/engine/geometry';
import type { SceneGraph } from '@repo/engine/scene';
import type { CanvasSurface } from '@/features/editor/core/hooks';
import {
  connectHandlePoint,
  routeBetweenPoints,
  routeConnection,
} from '@/features/editor/core/prototype/connectionRoute';
import { worldBox } from '@/features/editor/core/prototype/collectPrototypeConnections';
import { isPrototypeScreen } from '@/features/editor/core/prototype/prototypeTypes';
import { projectBox } from './prototypeSurfaceGeometry';

export const HANDLE_RADIUS = 7;
/** A press that moves less than this (px) is not a drag: it connects nothing. */
const DRAG_THRESHOLD = 4;

/** Where a connection dragged from a handle was let go. */
export type ConnectDrop =
  | {
      readonly kind: 'screen';
      readonly targetId: string;
      readonly forceOverlay: boolean;
    }
  /** On no screen: the client point, where the menu of target-less actions opens. */
  | {
      readonly kind: 'empty';
      readonly clientX: number;
      readonly clientY: number;
    };

/** A node's world box, re-read when it or an ancestor changes. */
export function useNodeBox(graph: SceneGraph, nodeId: string): Bounds | null {
  const chain: string[] = [];
  for (let id: string | null = nodeId; id !== null && chain.length < 1024;) {
    chain.push(id);
    id = graph.getNode(id)?.parentId ?? null;
  }
  const chainKey = chain.join('\u0000');
  const subscribe = useCallback(
    (notify: () => void) =>
      graph.subscribeNodes(chainKey.split('\u0000'), notify),
    [graph, chainKey],
  );
  const key = useSyncExternalStore(subscribe, () => {
    const box = worldBox(graph, nodeId);
    return box ? `${box.x},${box.y},${box.width},${box.height}` : '';
  });
  if (key === '') return null;
  const [x, y, width, height] = key.split(',').map(Number) as [
    number,
    number,
    number,
    number,
  ];
  return { x, y, width, height };
}

/** The topmost screen whose box holds a world point, other than `excludeId`. */
function screenAt(
  graph: SceneGraph,
  world: Point,
  excludeId: string,
): string | null {
  const roots = graph.getRootIds();
  for (let i = roots.length - 1; i >= 0; i--) {
    const id = roots[i]!;
    if (id === excludeId || !isPrototypeScreen(graph.getNode(id))) continue;
    const box = worldBox(graph, id);
    if (
      box &&
      world.x >= box.x &&
      world.x <= box.x + box.width &&
      world.y >= box.y &&
      world.y <= box.y + box.height
    ) {
      return id;
    }
  }
  return null;
}

interface ConnectDrag {
  readonly pointerId: number;
  readonly from: Point;
  readonly to: Point;
  /** The screen the pointer is over, if any. */
  readonly targetId: string | null;
}

/**
 * The ● handle on a connectable layer's right edge. Dragging it draws a live
 * connection, outlining the screen under the pointer with its name over the
 * corner; letting go reports where it landed. Escape cancels; Alt on release
 * asks for an overlay.
 */
export function ConnectHandle({
  graph,
  surface,
  sourceId,
  onDrop,
  onDragChange,
  onPointerInside,
}: {
  graph: SceneGraph;
  surface: CanvasSurface;
  sourceId: string;
  onDrop(drop: ConnectDrop): void;
  onDragChange(dragging: boolean): void;
  /** The pointer entered (true) or left (false) the handle. */
  onPointerInside(inside: boolean): void;
}) {
  const box = useNodeBox(graph, sourceId);
  const [drag, setDrag] = useState<ConnectDrag | null>(null);
  if (!box) return null;

  const source = projectBox(surface, box);
  const handle = connectHandlePoint(source);
  const toSurfacePoint = (clientX: number, clientY: number) =>
    surface.toSurface(surface.clientToWorld(clientX, clientY));
  const targetBox =
    drag?.targetId != null ? worldBox(graph, drag.targetId) : null;
  const targetRect = targetBox ? projectBox(surface, targetBox) : null;
  const targetName =
    drag?.targetId != null ? (graph.getNode(drag.targetId)?.name ?? '') : '';
  const liveRoute = drag
    ? targetRect
      ? routeConnection(source, targetRect)
      : routeBetweenPoints(handle, 'right', drag.to, null)
    : null;
  const end = () => {
    setDrag(null);
    onDragChange(false);
  };

  return (
    <>
      {drag && liveRoute && (
        <svg
          aria-hidden='true'
          className='absolute inset-0 h-full w-full overflow-visible'
        >
          {targetRect && (
            <rect
              x={targetRect.x}
              y={targetRect.y}
              width={targetRect.width}
              height={targetRect.height}
              fill='none'
              stroke='var(--prototype)'
              strokeWidth={2}
            />
          )}
          <path
            d={liveRoute.path}
            fill='none'
            stroke='var(--prototype)'
            strokeWidth={2}
          />
          <polygon points={liveRoute.arrow} fill='var(--prototype)' />
        </svg>
      )}
      {targetRect && (
        <div
          className='absolute max-w-60 truncate rounded-md px-1.5 py-0.5 text-caption font-medium whitespace-nowrap'
          style={{
            left: targetRect.x,
            top: targetRect.y - 4,
            transform: 'translateY(-100%)',
            background: 'var(--prototype)',
            color: 'var(--prototype-foreground)',
          }}
        >
          {targetName}
        </div>
      )}
      <button
        type='button'
        aria-label='Drag to connect to a frame'
        title='Drag onto a frame to connect. Hold Alt to open it as an overlay.'
        className='pointer-events-auto absolute rounded-full border-2'
        style={{
          left: handle.x - HANDLE_RADIUS,
          top: handle.y - HANDLE_RADIUS,
          width: HANDLE_RADIUS * 2,
          height: HANDLE_RADIUS * 2,
          background: 'var(--prototype)',
          borderColor: 'var(--prototype-foreground)',
          cursor: 'crosshair',
          touchAction: 'none',
        }}
        onPointerEnter={() => onPointerInside(true)}
        onPointerLeave={() => onPointerInside(false)}
        onPointerDown={(event) => {
          if (event.button !== 0) return;
          event.preventDefault();
          event.stopPropagation();
          event.currentTarget.setPointerCapture?.(event.pointerId);
          // Escape reaches the handle while the drag holds focus on it.
          event.currentTarget.focus();
          const at = toSurfacePoint(event.clientX, event.clientY);
          setDrag({
            pointerId: event.pointerId,
            from: at,
            to: at,
            targetId: null,
          });
          onDragChange(true);
        }}
        onPointerMove={(event) => {
          if (!drag || event.pointerId !== drag.pointerId) return;
          setDrag({
            ...drag,
            to: toSurfacePoint(event.clientX, event.clientY),
            targetId: screenAt(
              graph,
              surface.clientToWorld(event.clientX, event.clientY),
              sourceId,
            ),
          });
        }}
        onPointerUp={(event) => {
          if (!drag || event.pointerId !== drag.pointerId) return;
          end();
          const at = toSurfacePoint(event.clientX, event.clientY);
          if (
            Math.hypot(at.x - drag.from.x, at.y - drag.from.y) < DRAG_THRESHOLD
          )
            return;
          const target = screenAt(
            graph,
            surface.clientToWorld(event.clientX, event.clientY),
            sourceId,
          );
          onDrop(
            target !== null
              ? { kind: 'screen', targetId: target, forceOverlay: event.altKey }
              : {
                  kind: 'empty',
                  clientX: event.clientX,
                  clientY: event.clientY,
                },
          );
        }}
        onPointerCancel={() => drag && end()}
        onLostPointerCapture={() => drag && end()}
        onKeyDown={(event) => {
          if (event.key === 'Escape' && drag) {
            event.stopPropagation();
            end();
          }
        }}
      />
    </>
  );
}
