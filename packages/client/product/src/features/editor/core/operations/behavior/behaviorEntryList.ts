import {
  MAX_BEHAVIOR_ENTRIES_PER_NODE,
  validateBehaviorEntry,
  type BehaviorEntry,
} from '@repo/engine/nodes';

/** Fields of one entry an edit may change; the id is the entry's identity. */
export type BehaviorEntryPatch = Partial<Omit<BehaviorEntry, 'id'>>;

/** Append one entry; `null` once the node already holds the per-node maximum. */
export function withBehaviorEntryAdded(
  entries: readonly BehaviorEntry[],
  entry: BehaviorEntry,
): readonly BehaviorEntry[] | null {
  if (entries.length >= MAX_BEHAVIOR_ENTRIES_PER_NODE) return null;
  return [...entries, entry];
}

/**
 * Merge `patch` into the entry `entryId`. `null` when no entry has that id or
 * the merged entry fails the engine's validation (a too-long title, oversized
 * code, a malformed navigate target). A field patched to `undefined` is removed.
 */
export function withBehaviorEntryUpdated(
  entries: readonly BehaviorEntry[],
  entryId: string,
  patch: BehaviorEntryPatch,
): readonly BehaviorEntry[] | null {
  const index = entries.findIndex((entry) => entry.id === entryId);
  if (index < 0) return null;
  const merged = validateBehaviorEntry({
    ...entries[index],
    ...patch,
    id: entryId,
  });
  if (merged === null) return null;
  return entries.map((entry, i) => (i === index ? merged : entry));
}

/** Drop the entry `entryId`; an unknown id leaves the list as it was. */
export function withBehaviorEntryRemoved(
  entries: readonly BehaviorEntry[],
  entryId: string,
): readonly BehaviorEntry[] {
  return entries.filter((entry) => entry.id !== entryId);
}
