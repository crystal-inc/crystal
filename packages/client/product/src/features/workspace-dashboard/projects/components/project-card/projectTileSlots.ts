import type { WorkspaceSummary } from '@repo/workspace';

/**
 * What one quarter of a project tile holds.
 *
 * `more` stands for the workspaces past the two shown, and only appears when
 * there are some. `empty` is a slot the project has not grown into yet — it
 * draws nothing, so the tiles beside it keep their size.
 */
export type ProjectTileSlot =
  | { kind: 'workspace'; workspace: WorkspaceSummary }
  | { kind: 'more' }
  | { kind: 'add' }
  | { kind: 'empty' };

const SLOT_COUNT = 4;

/**
 * Most recently opened first. A workspace nobody has opened has no place on that
 * scale, so it sorts below every opened one and falls back to how new it is —
 * which keeps a just-created workspace near the front without letting it claim
 * to have been visited.
 */
function byMostRecentlyOpened(
  a: WorkspaceSummary,
  b: WorkspaceSummary,
): number {
  if (a.lastOpenedAt !== b.lastOpenedAt) {
    if (a.lastOpenedAt === null) return 1;
    if (b.lastOpenedAt === null) return -1;
    return b.lastOpenedAt - a.lastOpenedAt;
  }
  return b.createdAt - a.createdAt;
}

/**
 * The four slots of a project tile, in reading order.
 *
 * Workspaces fill from the top left, add takes the slot straight after them, and
 * anything past that stays empty — so the button sits next to the content at
 * every size instead of waiting in a fixed corner across a gap. A fourth
 * workspace is what introduces `more`: it takes the third slot, because a
 * project that holds more than it can show should say so rather than quietly
 * drop one.
 */
export function projectTileSlots(
  workspaces: readonly WorkspaceSummary[],
): readonly ProjectTileSlot[] {
  const ordered = [...workspaces].sort(byMostRecentlyOpened);
  const overflows = ordered.length > SLOT_COUNT - 1;
  const shown = ordered.slice(0, overflows ? SLOT_COUNT - 2 : ordered.length);

  const slots: ProjectTileSlot[] = shown.map((workspace) => ({
    kind: 'workspace',
    workspace,
  }));
  if (overflows) slots.push({ kind: 'more' });
  slots.push({ kind: 'add' });
  while (slots.length < SLOT_COUNT) slots.push({ kind: 'empty' });

  return slots;
}
