import { useMemo } from 'react';
import { useStore } from 'zustand';
import type { SceneGraph } from '@repo/engine/scene';
import type { Point } from '@repo/engine/geometry';
import { useCanvasSession } from '@/features/editor/core/workspace/CanvasSessionContext';

/** The canvas view comments are drawn over: its page, graph and screen mapping. */
export interface CommentCanvas {
  readonly viewId: string;
  readonly pageId: string | null;
  readonly graph: SceneGraph | null;
  /** The surface's size, in CSS px. */
  readonly width: number;
  readonly height: number;
  /** A world point → px within the canvas surface. */
  toSurface(world: Point): Point;
  /** A client (window) point → world. */
  clientToWorld(clientX: number, clientY: number): Point;
}

/** This view's page, pan and zoom; only the view's page and camera, not the scene. */
export function useCommentCanvas(): CommentCanvas {
  const session = useCanvasSession();
  const ports = session.binding.state;
  const pageId = useStore(ports.page, (state) => state.activePageId);
  const graph = useStore(ports.scene, (state) => state.graph) as SceneGraph | null;
  const x = useStore(ports.viewport, (state) => state.x);
  const y = useStore(ports.viewport, (state) => state.y);
  const scale = useStore(ports.viewport, (state) => state.scale);
  const originX = useStore(ports.viewportSize, (state) => state.originX);
  const originY = useStore(ports.viewportSize, (state) => state.originY);
  const width = useStore(ports.viewportSize, (state) => state.width);
  const height = useStore(ports.viewportSize, (state) => state.height);
  return useMemo(
    () => ({
      viewId: session.descriptor.viewId,
      pageId,
      graph,
      width,
      height,
      toSurface: (world) => ({
        x: world.x * scale + x - originX,
        y: world.y * scale + y - originY,
      }),
      clientToWorld: (clientX, clientY) => ({
        x: (clientX - x) / scale,
        y: (clientY - y) / scale,
      }),
    }),
    [session, pageId, graph, x, y, scale, originX, originY, width, height],
  );
}

/** The view's scene version: re-render when nodes change, so pins follow them. */
export function useSceneVersion(): number {
  const session = useCanvasSession();
  return useStore(session.binding.state.scene, (state) => state.version);
}
