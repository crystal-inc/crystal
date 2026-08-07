import type { FramePreset } from '@repo/engine/nodes';

/**
 * Whether a preset matches a search query. `query` MUST already be lowercased
 * and trimmed — the caller does that once per keystroke rather than once per
 * preset.
 *
 * Both dimension spellings are tested so a user can type what they see
 * ("402 × 874") or what is quicker to type ("402x874").
 */
export function matchesFramePreset(
  preset: FramePreset,
  query: string,
): boolean {
  if (preset.name.toLowerCase().includes(query)) return true;
  if (`${preset.width} × ${preset.height}`.includes(query)) return true;
  return `${preset.width}x${preset.height}`.includes(query);
}
