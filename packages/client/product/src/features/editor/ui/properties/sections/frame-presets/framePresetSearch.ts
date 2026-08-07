import type { FramePreset } from '@repo/engine/nodes';

/** Whether a query is worth testing against a dimension string at all. */
const CONTAINS_DIGIT = /\d/;

/**
 * Whether a preset matches a search query. `query` MUST already be lowercased
 * and trimmed — the caller does that once per keystroke rather than once per
 * preset.
 *
 * Both dimension spellings are tested so a user can type what they see
 * ("402 × 874") or what is quicker to type ("402x874").
 *
 * A query with no digit in it is matched against the NAME ONLY, because the
 * separators in those spellings are themselves searchable characters: `x` is a
 * substring of `${width}x${height}` for every preset in the catalog, so without
 * this guard someone typing `x` to find "X post" gets all 55 sizes back —
 * strictly worse than not filtering at all. `×` and a bare space degrade the
 * same way. Removing the guard reintroduces that bug.
 */
export function matchesFramePreset(
  preset: FramePreset,
  query: string,
): boolean {
  if (preset.name.toLowerCase().includes(query)) return true;
  if (!CONTAINS_DIGIT.test(query)) return false;
  if (`${preset.width} × ${preset.height}`.includes(query)) return true;
  return `${preset.width}x${preset.height}`.includes(query);
}
