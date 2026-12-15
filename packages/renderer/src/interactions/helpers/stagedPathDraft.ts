import {
  IDENTITY_AFFINE,
  type Affine2D,
  type Point,
} from '@repo/engine/geometry';
import {
  cloneNode,
  createNode,
  type BaseNode,
  type PathVertex,
} from '@repo/engine/nodes';
import { computeVertexBounds, normalizeVertices } from '@repo/engine/paths';
import { nodeSceneTarget } from '@repo/engine/scene';
import type { SharedEngineContext } from '../../core/EnginePlugin';
import { autoLayoutWorldAffine } from '../../render-core/chrome/AutoLayoutInsertionPreview';
import { effectiveSceneGraph } from '../../rendering/helpers/effectiveSceneGraph';
import { StagedPathCreation } from '../StagedPathCreation';
import { parentPlacement, type ParentPlacement } from './parentPlacement';
import { resolveCreationParent } from './resolveCreationStart';

export interface DraftSubPath {
  readonly vertices: readonly PathVertex[];
  readonly closed: boolean;
}

/**
 * One path a drawing tool (Pen, Pencil) is authoring: the container it goes
 * into, chosen by the creation rule at its first point, its staged preview
 * in that container's local space, and its commit.
 */
export class StagedPathDraft {
  readonly parentId: string | null;
  readonly parentWorldAffine: Affine2D;
  readonly placement: ParentPlacement;
  private readonly draft = createNode('path', {
    transform: { x: 0, y: 0, width: 1, height: 1, rotation: 0 },
  });
  private readonly creation: StagedPathCreation;
  private readonly context: SharedEngineContext;

  constructor(
    context: SharedEngineContext,
    firstPoint: Point,
    tool: 'pen' | 'pencil',
  ) {
    this.context = context;
    this.parentId = resolveCreationParent(context, firstPoint, this.draft);
    const graph = effectiveSceneGraph(
      context.state.getGraph(),
      context.localScene,
    );
    this.parentWorldAffine = this.parentId
      ? autoLayoutWorldAffine(context, graph, this.parentId)
      : IDENTITY_AFFINE;
    this.placement = parentPlacement(
      graph,
      this.parentId,
      () => this.parentWorldAffine,
    );
    this.creation = new StagedPathCreation({
      localScene: context.localScene,
      presence: context.presence,
      state: context.state,
      owner: Symbol(`${tool}-creation`),
      tool,
    });
  }

  /** Stage the path drawn so far, its box fitted to the parent-local vertices. */
  preview(subPaths: readonly DraftSubPath[]): void {
    const vertices = subPaths.flatMap((subPath) => subPath.vertices);
    if (vertices.length === 0) return;
    const bounds = computeVertexBounds(vertices);
    const node: BaseNode = cloneNode(this.draft, 'variant');
    node.components.transform = {
      x: bounds.minX,
      y: bounds.minY,
      width: Math.max(bounds.maxX - bounds.minX, 1),
      height: Math.max(bounds.maxY - bounds.minY, 1),
      rotation: 0,
    };
    node.components.path = {
      subPaths: subPaths.map((subPath) => ({
        vertices: normalizeVertices(subPath.vertices, bounds),
        closed: subPath.closed,
      })),
      fillRule: 'nonzero',
    };
    this.creation.preview(node, this.parentId);
  }

  /** Commit the staged path and select it; a finishing gesture returns to Move. */
  async commit(returnToMove: boolean): Promise<void> {
    const node = await this.creation.commit('Create path');
    if (!node) return;
    this.context.state.select([nodeSceneTarget(node.id)]);
    if (returnToMove) this.context.state.setActiveTool('move');
  }

  cancel(): void {
    this.creation.cancel();
  }
}
