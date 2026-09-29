import type { ParseResult } from '@repo/ui-kit/hooks';

/**
 * Validates renaming the dot-path group `oldPrefix` to `input` within one Set.
 * Refuses an empty name and a name another group (or Token) of that Set
 * already occupies; the group's own members never count as a collision, and
 * a sibling that merely shares leading characters (`tone` vs `toner`) is not
 * the same group.
 */
export function validateGroupRename(
  oldPrefix: string,
  input: string,
  pathsInSet: readonly string[],
): ParseResult<string> {
  const next = input.trim();
  if (next === '') return { ok: false, error: 'Name cannot be empty' };
  if (next === oldPrefix) return { ok: true, value: next };
  const collides = pathsInSet.some((path) => {
    const inOldGroup = path === oldPrefix || path.startsWith(`${oldPrefix}.`);
    if (inOldGroup) return false;
    return path === next || path.startsWith(`${next}.`);
  });
  return collides
    ? { ok: false, error: `Tokens already exist under "${next}"` }
    : { ok: true, value: next };
}
