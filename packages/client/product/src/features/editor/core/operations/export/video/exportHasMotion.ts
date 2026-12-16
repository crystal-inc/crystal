import type { BaseNode } from '@repo/engine/nodes';
import type { ProgramDefinition } from '@repo/paint';
import {
  finishSelectionWork,
  walkSelectionScope,
  type SelectionScope,
} from '@/features/editor/core/operations/walkSelectionSubtree';

export interface ExportMotionScope extends SelectionScope {
  readonly programs: { get(id: string): ProgramDefinition | undefined };
}

/**
 * Whether a program reads the `time` built-in, in its source or its state
 * pass: render-core's `reads_time_builtin`, the same whole-identifier scan.
 */
export function programReadsTime(
  def: Pick<ProgramDefinition, 'source' | 'pass'>,
): boolean {
  return (
    readsIdentifier(def.source, 'time') ||
    (def.pass !== undefined && readsIdentifier(def.pass.source, 'time'))
  );
}

const IDENTIFIER_CHAR = /[\p{L}\p{N}_]/u;

function readsIdentifier(source: string, ident: string): boolean {
  for (
    let i = source.indexOf(ident);
    i !== -1;
    i = source.indexOf(ident, i + 1)
  ) {
    const before = source[i - 1];
    const after = source[i + ident.length];
    if (
      (before === undefined || !IDENTIFIER_CHAR.test(before)) &&
      (after === undefined || !IDENTIFIER_CHAR.test(after))
    )
      return true;
  }
  return false;
}

/** Program ids of the node's visible program fills, strokes and effects. */
function* visibleProgramIds(node: BaseNode): Generator<string> {
  const c = node.components;
  for (const item of [...(c.fills?.fills ?? []), ...(c.strokes?.strokes ?? [])])
    if (item.visible && item.paint.type === 'program')
      yield item.paint.programId;
  for (const effect of c.effects?.effects ?? [])
    if (effect.visible && effect.type === 'program') yield effect.programId;
}

/**
 * Whether a video export of the scope moves. The exporter draws every frame
 * at its own time with no pointer and a stateful fill's first state, so only
 * a visible program that reads `time` changes between frames. Stops at the
 * first one; resolved instance layers carry their component's programs.
 */
export function* exportHasMotionSteps(
  input: ExportMotionScope,
): Generator<void, boolean> {
  const animates = new Map<string, boolean>();
  for (const resolved of walkSelectionScope(input)) {
    yield;
    if (!resolved) continue;
    for (const id of visibleProgramIds(resolved.node)) {
      let reads = animates.get(id);
      if (reads === undefined) {
        const def = input.programs.get(id);
        reads = def !== undefined && programReadsTime(def);
        animates.set(id, reads);
      }
      if (reads) return true;
    }
  }
  return false;
}

export function exportHasMotion(input: ExportMotionScope): boolean {
  return finishSelectionWork(exportHasMotionSteps(input));
}
