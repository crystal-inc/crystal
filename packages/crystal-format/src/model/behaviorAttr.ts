import {
  MAX_BEHAVIOR_ENTRIES_PER_NODE,
  validateBehaviorEntry,
  type BehaviorEntry,
} from '@repo/engine/nodes';
import type { AttrSpec } from './attrs';
import type { CrystalAttrValue } from './types';

/**
 * `behavior={[…]}` — the node's behavior entries as one JSON array, printed
 * only when the component carries at least one entry. Strict: the whole value
 * is rejected when it is not an array, holds more than the engine's per-node
 * cap, holds any entry the engine's validator drops, or repeats an entry id.
 */
export const behaviorSpec: AttrSpec<'behavior'> = {
  attr: 'behavior',
  component: 'behavior',
  printInert: true,
  read(components) {
    const entries = components.behavior?.entries;
    if (entries === undefined || entries.length === 0) return undefined;
    return entries as unknown as CrystalAttrValue;
  },
  write(value, draft) {
    if (!Array.isArray(value)) return 'behavior: expected an array of behavior entries';
    if (value.length > MAX_BEHAVIOR_ENTRIES_PER_NODE) {
      return `behavior: at most ${MAX_BEHAVIOR_ENTRIES_PER_NODE} entries`;
    }
    const entries: BehaviorEntry[] = [];
    const ids = new Set<string>();
    for (const [index, raw] of value.entries()) {
      const entry = validateBehaviorEntry(raw);
      if (entry === null) return `behavior: entry ${index} is not a valid behavior entry`;
      if (ids.has(entry.id)) return `behavior: duplicate entry id "${entry.id}"`;
      ids.add(entry.id);
      entries.push(entry);
    }
    draft.behavior = { entries };
    return undefined;
  },
};
