import type { BaseNode } from '@repo/engine/nodes';
import type {
  ProgramDefinition,
  ProgramEffect,
  ProgramPaint,
} from '@repo/paint';
import {
  finishSelectionWork,
  walkSelectionScope,
  type SelectionScope,
} from '@/features/editor/core/operations/walkSelectionSubtree';
import { programMoves } from './programMoves';

export interface ExportMotionScope extends SelectionScope {
  readonly programs: { get(id: string): ProgramDefinition | undefined };
}

/** The node's visible program fills, strokes and effects. */
function* visiblePrograms(
  node: BaseNode,
): Generator<ProgramPaint | ProgramEffect> {
  const c = node.components;
  for (const item of [...(c.fills?.fills ?? []), ...(c.strokes?.strokes ?? [])])
    if (item.visible && item.paint.type === 'program') yield item.paint;
  for (const effect of c.effects?.effects ?? [])
    if (effect.visible && effect.type === 'program') yield effect;
}

/**
 * Whether a video export of the scope moves. The exporter draws every frame
 * at its own time with no pointer and a stateful fill's first state, so only
 * a visible program whose clock runs changes between frames. Stops at the
 * first one; resolved instance layers carry their component's programs.
 */
export function* exportHasMotionSteps(
  input: ExportMotionScope,
): Generator<void, boolean> {
  const moves = new Map<string, ReturnType<typeof programMoves>>();
  for (const resolved of walkSelectionScope(input)) {
    yield;
    if (!resolved) continue;
    for (const { programId, inputs } of visiblePrograms(resolved.node)) {
      let moving = moves.get(programId);
      if (!moving) {
        const def = input.programs.get(programId);
        moving = def ? programMoves(def) : () => false;
        moves.set(programId, moving);
      }
      if (moving(inputs)) return true;
    }
  }
  return false;
}

export function exportHasMotion(input: ExportMotionScope): boolean {
  return finishSelectionWork(exportHasMotionSteps(input));
}
