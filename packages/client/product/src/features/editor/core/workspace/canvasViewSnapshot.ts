import { z } from 'zod';
import {
  sceneTargetKey,
  componentLayerId,
  type SceneTarget,
} from '@repo/engine/scene';
import type { ViewportState } from '@repo/engine/geometry';
import {
  createSceneSelection,
  captureSceneSelection,
  type SceneSelectionSnapshot,
} from '../selection/sceneSelection';
import type { CanvasSession } from './canvasSession';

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
  const camera = session.binding.state.viewport.getState();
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
    primaryKey: z.string().nullable(),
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
  const primary = targets
    .map(sceneTargetKey)
    .find((key) => key === parsed.data.selection.primaryKey);
  return {
    ...parsed.data,
    selection: captureSceneSelection(createSceneSelection(targets, primary)),
  };
}
