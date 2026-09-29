import {
  childrenOf,
  parentKey,
  print,
  withNode,
  type CrystalNode,
} from '@repo/crystal-format';
import { generateId } from '@repo/shared';
import type { ValidCompletion } from '../types';
import type { InsertRequest } from '../window/buildInsertRequest';
import { validateCompletion } from './validateCompletion';

const near = (a: number, b: number): boolean => Math.abs(a - b) <= 0.01;
const number = (value: unknown): number | null =>
  typeof value === 'number' && Number.isFinite(value) ? value : null;

function style(node: CrystalNode): string {
  return JSON.stringify(
    Object.fromEntries(
      Object.entries(node.attrs)
        .filter(([key]) => !['name', 'x', 'y'].includes(key))
        .sort(([a], [b]) => a.localeCompare(b)),
    ),
  );
}

function peers(
  a: CrystalNode | undefined,
  b: CrystalNode | undefined,
): boolean {
  return (
    a !== undefined &&
    b !== undefined &&
    a.type === b.type &&
    style(a) === style(b) &&
    a.attrs.locked !== true &&
    b.attrs.locked !== true &&
    a.attrs.visible !== false &&
    b.attrs.visible !== false
  );
}

function step(
  a: CrystalNode,
  b: CrystalNode,
): { dx: number; dy: number } | null {
  const ax = number(a.attrs.x);
  const ay = number(a.attrs.y);
  const bx = number(b.attrs.x);
  const by = number(b.attrs.y);
  if (ax === null || ay === null || bx === null || by === null) return null;
  const dx = bx - ax;
  const dy = by - ay;
  if (dx > 0.01 && near(dy, 0)) return { dx, dy: 0 };
  if (dy > 0.01 && near(dx, 0)) return { dx: 0, dy };
  return null;
}

function missingSlot(
  siblings: readonly CrystalNode[],
  index: number,
): { dx: number; dy: number } | null {
  const before = siblings[index - 1];
  const focus = siblings[index];
  const after = siblings[index + 1];
  if (!peers(before, focus) || !peers(focus, after)) return null;
  const first = step(before!, focus!);
  const second = step(focus!, after!);
  if (
    !first ||
    !second ||
    !near(second.dx, first.dx * 2) ||
    !near(second.dy, first.dy * 2)
  )
    return null;
  return first;
}

function visualEnd(
  siblings: readonly CrystalNode[],
  focus: CrystalNode,
): { dx: number; dy: number } | null {
  const matching = siblings.filter((node) => peers(node, focus));
  if (matching.length < 3) return null;
  for (const axis of ['x', 'y'] as const) {
    const cross = axis === 'x' ? 'y' : 'x';
    const aligned = matching.filter((node) =>
      near(number(node.attrs[cross]) ?? NaN, number(focus.attrs[cross]) ?? NaN),
    );
    if (aligned.length < 3) continue;
    aligned.sort(
      (a, b) => (number(a.attrs[axis]) ?? 0) - (number(b.attrs[axis]) ?? 0),
    );
    if (aligned.at(-1)?.id !== focus.id) continue;
    const last = aligned.slice(-3);
    const first = step(last[0]!, last[1]!);
    const second = step(last[1]!, last[2]!);
    if (
      first &&
      second &&
      near(first.dx, second.dx) &&
      near(first.dy, second.dy)
    )
      return second;
  }
  return null;
}

/** A conservative geometry-only fallback when the model offers no valid patch. It never invents text. */
export function geometricFallback(
  request: InsertRequest,
  authored: ReadonlySet<string>,
): ValidCompletion | null {
  const { doc } = request.window;
  const focus = doc.nodes.get(request.afterId);
  if (!focus || focus.type !== 'rect') return null;
  if (childrenOf(doc, parentKey(focus.pageId, focus.id)).length > 0)
    return null;
  const parent =
    focus.parentId === null ? undefined : doc.nodes.get(focus.parentId);
  if (typeof parent?.attrs.layout === 'string') return null;
  const ids = childrenOf(doc, parentKey(focus.pageId, focus.parentId));
  const nodes = ids.map((id) => doc.nodes.get(id)!).filter(Boolean);
  const index = ids.indexOf(focus.id);
  if (index < 0) return null;
  const delta = missingSlot(nodes, index) ?? visualEnd(nodes, focus);
  if (!delta) return null;
  const x = number(focus.attrs.x);
  const y = number(focus.attrs.y);
  if (x === null || y === null) return null;
  const candidate = withNode(
    doc,
    {
      ...focus,
      id: generateId(),
      attrs: { ...focus.attrs, x: x + delta.dx, y: y + delta.dy },
    },
    index + 1,
  );
  const verdict = validateCompletion({
    shape: 'insert',
    window: request.window,
    candidateText: print(candidate),
    authored,
    parentId: request.parentId,
    afterId: request.afterId,
    beforeId: request.beforeId,
  });
  return verdict.kind === 'patch' ? verdict : null;
}
