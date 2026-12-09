import { z } from 'zod';
import { componentLayerId, type SceneTarget } from '@repo/engine/scene';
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
  /**
   * Main's camera on each other page it showed, so going back to a page
   * returns to where it was. Absent in snapshots saved before pages had their
   * own camera, and ignored by clients older than it.
   */
  readonly pageCameras?: Readonly<Record<string, ViewportState>>;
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

const cameraSchema = z.object({
  x: z.number().finite(),
  y: z.number().finite(),
  scale: z.number().finite().positive(),
});

const snapshotSchema = z.object({
  workspaceId: z.string().min(1),
  pageId: z.string().min(1),
  camera: cameraSchema,
  // One bad entry drops the page cameras, never the snapshot.
  pageCameras: z
    .record(z.string().min(1), cameraSchema)
    .optional()
    .catch(undefined),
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
  const { pageCameras, ...snapshot } = parsed.data;
  return {
    ...snapshot,
    ...(pageCameras ? { pageCameras } : {}),
    selection: captureSceneSelection(createSceneSelection(targets)),
  };
}
