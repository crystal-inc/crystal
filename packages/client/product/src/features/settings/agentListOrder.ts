/** How many rows the Integrated agents list shows before Show N more agents. */
export const AGENT_LIST_LIMIT = 7;

/**
 * The order of the Integrated agents list (owner decision D, 2026-12-12). `rows` come in their
 * standing order: Claude Code and Codex, then the Popular agents, then the rest.
 *
 * - The user's own agents (`isOwn`: set up on this device, connected or signed out) come first,
 *   all of them, however many.
 * - Then the agents that fill the list (`fillsList`: Claude Code, Codex and the Popular ones) the
 *   user has not set up, up to `AGENT_LIST_LIMIT` rows in all.
 * - Everything else is behind Show N more agents, in the same order.
 *
 * Within each group the standing order holds, so Claude Code and Codex lead whichever group they
 * are in, and fall behind Show more only when the user's own agents leave no room.
 */
export function orderAgentList<T>(
  rows: readonly T[],
  rule: { isOwn: (row: T) => boolean; fillsList: (row: T) => boolean },
): { shown: readonly T[]; more: readonly T[] } {
  const own = rows.filter(rule.isOwn);
  const rest = rows.filter((row) => !rule.isOwn(row));
  const room = Math.max(0, AGENT_LIST_LIMIT - own.length);
  const fill = rest.filter(rule.fillsList).slice(0, room);
  return {
    shown: [...own, ...fill],
    more: rest.filter((row) => !fill.includes(row)),
  };
}
