import { useMemo } from 'react';
import { useStore } from 'zustand';
import type { SceneGraph } from '@repo/engine/scene';
import type { Point } from '@repo/engine/geometry';
import type { CommentThread, WorkspaceDoc } from '@repo/workspace';
import { useCanvasSession } from '@/features/editor/core/workspace/CanvasSessionContext';
import { useSceneDependencyRevision } from '@/features/editor/core/hooks/sceneDependencies';
import { anchorWorldPoint } from './anchors';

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
  const graph = useStore(
    ports.scene,
    (state) => state.graph,
  ) as SceneGraph | null;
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

/** Where a thread's pin sits in the world; `detached` once its node is gone. */
export type CommentPinPoint = ReturnType<typeof anchorWorldPoint>;

/**
 * Where each thread's pin sits, by thread id. Placed anew when an anchor can
 * have moved: an anchored node or one of its ancestors changes, appears or
 * goes. Other scene writes leave the pins, and the map, as they are.
 */
export function useCommentPinPoints(
  doc: WorkspaceDoc,
  graph: SceneGraph | null,
  threads: readonly CommentThread[],
): ReadonlyMap<string, CommentPinPoint> {
  const anchored = threads.flatMap((thread) =>
    thread.anchor.kind === 'node' ? [thread.anchor.nodeId] : [],
  );
  const revision = useSceneDependencyRevision(
    doc,
    graph,
    anchored.join('\n'),
    (dependencies, current) => {
      for (const id of anchored) {
        dependencies.nodes.add(id);
        for (const ancestor of current.getAncestors(id))
          dependencies.nodes.add(ancestor.id);
      }
    },
  );
  return useMemo(
    () =>
      new Map(
        graph
          ? threads.map((thread) => [
              thread.id,
              anchorWorldPoint(graph, thread.anchor),
            ])
          : [],
      ),
    // The graph stays the same object while its nodes move: `revision` says
    // when what an anchor reads from it changed.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [graph, threads, revision],
  );
}
