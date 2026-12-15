/** Stable placement inputs for a Move; one walk emits the complete preview.
 * Placement adapters and start transforms are compiled once while the committed
 * scene and hierarchy are unchanged. Structural edits use the ordinary plan.
 */
import type { Affine2D, Bounds, Point } from '@repo/engine/geometry';
import type { SnapWriteError } from '@repo/engine/snapping';
import {
  normalizeTransformForWrite,
  shouldWriteExactTransformByType,
  type BaseNode,
  type TransformComponent,
} from '@repo/engine/nodes';
import { PreparedTranslationReadout } from '../../../core/PreparedTranslationReadout';
import { PreparedRootTranslation } from '../../../core/PreparedRootTranslation';
import type { SceneGraphLike } from '@repo/engine/scene';
import type { NodeComponentOverride } from '../../../core/PresenceProvider';
import type { NodePresenceFrame } from '../../NodeLiveEditSession';
import {
  parentPlacement,
  type ParentPlacement,
} from '../../helpers/parentPlacement';
import { flexFlowParent } from '../../../systems/sceneGeometry/flexFlow';

interface Member {
  readonly node: BaseNode;
  readonly id: string;
  readonly type: BaseNode['type'];
  readonly transform: TransformComponent;
  readonly start: Point;
  readonly normalize: boolean;
  readonly placement: ParentPlacement | null;
}

export interface TranslationFrame {
  readonly presence: NodePresenceFrame;
  readonly bounds: Bounds;
  /** How far, per axis, the whole-pixel write moved any member off the exact
   *  translation: what a snap guide may be short by and still be a snap. */
  readonly writeError: SnapWriteError;
}

export class PreparedDragTranslation {
  private readonly members: readonly Member[];
  private readonly readout: PreparedTranslationReadout;
  private readonly rootTranslation: PreparedRootTranslation | null;
  private readonly primaryId: string;
  private readonly primaryStart: Point;
  private readonly nodeIds: readonly string[];
  private readonly carriedIds: ReadonlySet<string>;
  private readonly sourceGraph: SceneGraphLike;
  private readonly sourceVersion: number;

  private constructor(
    members: readonly Member[],
    primaryId: string,
    primaryStart: Point,
    nodeIds: readonly string[],
    carriedIds: ReadonlySet<string>,
    sourceGraph: SceneGraphLike,
    sourceVersion: number,
  ) {
    this.members = members;
    this.readout = new PreparedTranslationReadout(
      sourceGraph,
      sourceVersion,
      primaryId,
      members,
    );
    this.primaryId = primaryId;
    this.primaryStart = primaryStart;
    this.nodeIds = nodeIds;
    this.carriedIds = carriedIds;
    this.sourceGraph = sourceGraph;
    this.sourceVersion = sourceVersion;
    this.rootTranslation = members.every(
      (member) =>
        member.node.parentId === null &&
        [
          member.start.x,
          member.start.y,
          member.transform.width,
          member.transform.height,
        ].every(Number.isFinite),
    )
      ? new PreparedRootTranslation(
          members.map((member) => ({
            id: member.id,
            transform: member.transform,
            start: member.start,
            round:
              member.normalize && !shouldWriteExactTransformByType(member.type),
          })),
          primaryId,
          primaryStart,
          nodeIds,
          sourceGraph,
          sourceVersion,
        )
      : null;
  }

  static prepare(input: {
    readonly graph: SceneGraphLike;
    readonly sourceGraph: SceneGraphLike;
    readonly sourceVersion: number;
    readonly primaryId: string;
    readonly primaryStart: Point;
    readonly otherStarts: ReadonlyMap<string, Point>;
    readonly carriedIds: ReadonlySet<string>;
    readonly autoLayoutAffine: (parentId: string) => Affine2D;
  }): PreparedDragTranslation | null {
    const members: Member[] = [];
    // Call-local adapter sharing; the compiled frame owns the resulting values.
    const placements = new Map<string, ParentPlacement>();
    const add = (id: string, start: Point): boolean => {
      const node = input.graph.getNode(id);
      if (!node) return false;
      // The preview shows what the commit writes: whole pixels, unless an
      // Auto Layout flow places the node (it writes no position) or its type
      // keeps exact geometry.
      const normalize = flexFlowParent(input.graph, id) === null;
      let placement: ParentPlacement | null = null;
      if (normalize && node.parentId !== null) {
        placement =
          placements.get(node.parentId) ??
          parentPlacement(input.graph, node.parentId, input.autoLayoutAffine);
        placements.set(node.parentId, placement);
      }
      members.push({
        node,
        id,
        type: node.type,
        transform: { ...node.components.transform },
        start: { ...start },
        normalize,
        placement,
      });
      return true;
    };
    if (!add(input.primaryId, input.primaryStart)) return null;
    for (const [id, start] of input.otherStarts)
      if (!add(id, start)) return null;
    return new PreparedDragTranslation(
      members,
      input.primaryId,
      { ...input.primaryStart },
      members.map((m) => m.id),
      new Set(input.carriedIds),
      input.sourceGraph,
      input.sourceVersion,
    );
  }

  dispose(): void {
    this.readout.dispose();
    this.rootTranslation?.dispose();
  }

  project(primaryTarget: Point): TranslationFrame {
    const dx = primaryTarget.x - this.primaryStart.x;
    const dy = primaryTarget.y - this.primaryStart.y;
    // Back where it started, nothing is written (the commit's no-motion
    // rule), so an authored fractional position is shown as it is.
    const moved = dx !== 0 || dy !== 0;
    const rootFrame = moved
      ? this.rootTranslation?.project(primaryTarget)
      : undefined;
    const { overrides, bounds, errorX, errorY } = rootFrame
      ? { ...rootFrame, errorX: rootFrame.error, errorY: rootFrame.error }
      : this.projectMembers(primaryTarget, dx, dy, moved);
    this.readout.register(overrides, primaryTarget);
    return {
      presence: {
        nodeIds: this.nodeIds,
        overrides,
        transformSpace: 'world',
        ...(errorX <= 1 && errorY <= 1
          ? {
              rigidTranslation: {
                sourceGraph: this.sourceGraph,
                sourceVersion: this.sourceVersion,
                dx,
                dy,
                errorX: errorX + 1e-6,
                errorY: errorY + 1e-6,
                nodeIds: this.carriedIds,
              },
            }
          : {}),
      },
      bounds,
      writeError: { x: errorX, y: errorY },
    };
  }

  private projectMembers(
    primaryTarget: Point,
    dx: number,
    dy: number,
    normalize: boolean,
  ) {
    const overrides = new Map<string, NodeComponentOverride>();
    let errorX = 0,
      errorY = 0,
      minX = Infinity,
      minY = Infinity,
      maxX = -Infinity,
      maxY = -Infinity;
    for (const member of this.members) {
      let x =
        member.id === this.primaryId ? primaryTarget.x : member.start.x + dx;
      let y =
        member.id === this.primaryId ? primaryTarget.y : member.start.y + dy;
      if (normalize && member.normalize) {
        if (member.placement) {
          const local = normalizeTransformForWrite(
            member.type,
            member.placement.toLocal({ x, y }, member.transform),
          );
          const world = member.placement.toWorld(local, member.transform);
          x = world.x;
          y = world.y;
        } else {
          const local = normalizeTransformForWrite(member.type, { x, y });
          x = local.x;
          y = local.y;
        }
      }
      overrides.set(member.id, { transform: { ...member.transform, x, y } });
      errorX = Math.max(errorX, Math.abs(x - member.start.x - dx));
      errorY = Math.max(errorY, Math.abs(y - member.start.y - dy));
      const x2 = x + member.transform.width,
        y2 = y + member.transform.height;
      minX = Math.min(minX, x, x2);
      minY = Math.min(minY, y, y2);
      maxX = Math.max(maxX, x, x2);
      maxY = Math.max(maxY, y, y2);
    }
    return {
      overrides,
      bounds: { x: minX, y: minY, width: maxX - minX, height: maxY - minY },
      errorX,
      errorY,
    };
  }
}
