import { z } from 'zod';
import { componentLayerId, type SceneTarget } from '@repo/engine/scene';
import type { ViewportState } from '@repo/engine/geometry';
import {
  createSceneSelection,
  captureSceneSelection,
  type SceneSelectionSnapshot,
} from '../selection/sceneSelection';
import type { CanvasSession } from './canvasSession';
import type { CanvasViewStatePorts } from '../engine/canvasStateBinding';

const retainedCameras = new WeakMap<
  CanvasViewStatePorts['viewport'],
  ViewportState
>();

/** A temporary presentation may navigate the live renderer without replacing the view's saved camera. */
export function retainCanvasSnapshotCamera(
  viewport: CanvasViewStatePorts['viewport'],
) {
  const camera = viewport.getState();
  const retained = { x: camera.x, y: camera.y, scale: camera.scale };
  retainedCameras.set(viewport, retained);
  return () => {
    if (retainedCameras.get(viewport) === retained)
      retainedCameras.delete(viewport);
  };
}

/** Restorable UI state belongs to the view, independent of any loaded Page instance. */
export interface CanvasViewSnapshot {
  readonly workspaceId: string;
  readonly pageId: string;
  readonly camera: ViewportState;
  readonly selection: SceneSelectionSnapshot;
}
export function captureCanvasViewSnapshot(
  session: CanvasSession,
): CanvasViewSnapshot {
  const camera =
    retainedCameras.get(session.binding.state.viewport) ??
    session.binding.state.viewport.getState();
  return {
    workspaceId: session.document.id,
    pageId: session.binding.state.page.getState().activePageId ?? '',
    camera: { x: camera.x, y: camera.y, scale: camera.scale },
    selection: captureSceneSelection(
      session.binding.state.selection.getState().selection,
    ),
  };
}

const snapshotSchema = z.object({
  workspaceId: z.string().min(1),
  pageId: z.string().min(1),
  camera: z.object({
    x: z.number().finite(),
    y: z.number().finite(),
    scale: z.number().finite().positive(),
  }),
  selection: z.object({
    targets: z.array(
      z.discriminatedUnion('kind', [
        z.object({ kind: z.literal('node'), nodeId: z.string().min(1) }),
        z.object({
          kind: z.literal('instance-layer'),
          instanceId: z.string().min(1),
          layerPath: z.array(z.string().min(1)).min(1),
        }),
      ]),
    ),
  }),
});

/** Unknown stored UI must be valid AND belong to the resource being acquired. */
export function decodeCanvasViewSnapshot(
  value: unknown,
  workspaceId: string,
  pageId?: string,
): CanvasViewSnapshot | undefined {
  const parsed = snapshotSchema.safeParse(value);
  if (
    !parsed.success ||
    parsed.data.workspaceId !== workspaceId ||
    (pageId !== undefined && parsed.data.pageId !== pageId)
  )
    return;
  const targets: SceneTarget[] = parsed.data.selection.targets.map((target) =>
    target.kind === 'node'
      ? target
      : { ...target, layerPath: target.layerPath.map(componentLayerId) },
  );
  return {
    ...parsed.data,
    selection: captureSceneSelection(createSceneSelection(targets)),
  };
}
