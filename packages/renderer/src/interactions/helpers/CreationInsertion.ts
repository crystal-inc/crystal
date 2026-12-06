import type { Point } from '@repo/engine/geometry';
import type { SceneGraphLike } from '@repo/engine/scene';
import type { SharedEngineContext } from '../../core/EnginePlugin';
import {
  chooseAutoLayoutInsertion,
  publishAutoLayoutInsertion,
} from '../../render-core/chrome/AutoLayoutInsertionPreview';
import { resolveAutoLayoutStructuralIndex } from '../../rendering/helpers/autoLayoutInsertion';

/** The last visible insertion boundary belongs to its gesture, even when the
 * document accepts the creation after release or after another gesture starts. */
export class CreationInsertion {
  private choice: ReturnType<typeof chooseAutoLayoutInsertion> = null;

  get parentId(): string | null {
    return this.choice?.parentId ?? null;
  }

  show(
    context: SharedEngineContext,
    parentId: string | null,
    point: Point,
  ): void {
    this.choice =
      parentId === null
        ? null
        : chooseAutoLayoutInsertion(context, parentId, point);
    publishAutoLayoutInsertion(context, this.choice);
  }

  indexIn(graph: SceneGraphLike, parentId: string | null): number | undefined {
    const choice = this.choice;
    if (!choice || choice.parentId !== parentId) return undefined;
    return resolveAutoLayoutStructuralIndex(
      graph.getChildIds(parentId),
      choice.flowIds,
      choice.flowSlot,
    );
  }
}
