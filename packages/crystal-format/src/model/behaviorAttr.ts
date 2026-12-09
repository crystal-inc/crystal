import {
  MAX_BEHAVIOR_ENTRIES_PER_NODE,
  diagnoseBehaviorEntry,
  type BehaviorEntry,
} from '@repo/engine/nodes';
import { generateId } from '@repo/shared';
import type { AttrDiagnostic, AttrSpec } from './attrs';
import type { CrystalAttrValue } from './types';

const isPlainObject = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value);

/** The entry's own id when it carries a usable one. */
const entryId = (raw: unknown): string | undefined => {
  const id = isPlainObject(raw) ? raw.id : undefined;
  return typeof id === 'string' && id.length > 0 ? id : undefined;
};

/** `entry <index>`, plus the entry's own id when it carries a usable one. */
const entryDetail = (index: number, raw: unknown): string => {
  const id = entryId(raw);
  return id === undefined
    ? `entry ${index}`
    : `entry ${index} ${JSON.stringify(id)}`;
};

/**
 * `behavior={[…]}` — the node's behavior entries as one JSON array, printed
 * only when the component carries at least one entry. Each entry may carry a
 * `description` and `params` (the engine's `BehaviorParam`s); they print as
 * part of the entry's JSON, numbers at the format's 4 decimals. Strict: the
 * whole value is rejected when it is not an array, holds more than the
 * engine's per-node cap, holds any entry the engine's validator drops or would
 * repair (an invalid description, a dropped or clamped param), or repeats an
 * entry id; an empty array is accepted and normalized to no attribute (and no
 * component). Lenient: `repair` works entry by entry — it drops only invalid
 * entries, generates a missing id, regenerates a duplicate one and keeps at
 * most the cap; inside a kept entry it drops an invalid description and each
 * invalid param on its own and clamps an out-of-range number, reporting each
 * change; a non-array value drops the whole attribute.
 * A collapsed window line prints only `behaviors="<n>"` — never code bodies.
 */
export const behaviorSpec: AttrSpec<'behavior'> = {
  attr: 'behavior',
  component: 'behavior',
  printInert: true,
  absentWhen: (value) => Array.isArray(value) && value.length === 0,
  collapsedSummary: {
    attr: 'behaviors',
    summarize: (value) => String((value as readonly unknown[]).length),
  },
  repair(value) {
    const problems: AttrDiagnostic[] = [];
    const problem = (
      message: string,
      detail?: string,
      loss?: Pick<AttrDiagnostic, 'loss' | 'partId'>,
    ): void => {
      problems.push({
        code: 'invalid-attr',
        attr: 'behavior',
        message,
        ...(detail === undefined ? {} : { detail }),
        ...loss,
      });
    };
    if (!Array.isArray(value)) {
      problem('behavior: expected an array of behavior entries', undefined, {
        loss: 'value',
      });
      return { value: undefined, problems };
    }
    const kept: BehaviorEntry[] = [];
    const ids = new Set<string>();
    for (const [index, raw] of (value as readonly unknown[]).entries()) {
      const detail = entryDetail(index, raw);
      const id = entryId(raw);
      const lost = {
        loss: 'part' as const,
        ...(id === undefined ? {} : { partId: id }),
      };
      if (kept.length >= MAX_BEHAVIOR_ENTRIES_PER_NODE) {
        problem(
          `behavior: ${detail} dropped — at most ${MAX_BEHAVIOR_ENTRIES_PER_NODE} entries`,
          detail,
          lost,
        );
        continue;
      }
      const missingId =
        isPlainObject(raw) && (raw.id === undefined || raw.id === '');
      const repaired = diagnoseBehaviorEntry(
        missingId ? { ...raw, id: generateId() } : raw,
      );
      if (!repaired.ok) {
        problem(
          `behavior: ${detail} was dropped — ${repaired.reason}`,
          detail,
          lost,
        );
        continue;
      }
      const { entry } = repaired;
      for (const repair of repaired.repairs)
        problem(`behavior: ${detail} ${repair.message}`, detail);
      if (missingId)
        problem(
          `behavior: ${detail} had no id; generated "${entry.id}"`,
          detail,
        );
      if (ids.has(entry.id)) {
        let id = generateId();
        while (ids.has(id)) id = generateId();
        problem(
          `behavior: ${detail} repeats an id; regenerated "${id}"`,
          detail,
        );
        kept.push({ ...entry, id });
        ids.add(id);
        continue;
      }
      ids.add(entry.id);
      kept.push(entry);
    }
    return {
      value:
        kept.length === 0 ? undefined : (kept as unknown as CrystalAttrValue),
      problems,
    };
  },
  read(components) {
    const entries = components.behavior?.entries;
    if (entries === undefined || entries.length === 0) return undefined;
    return entries as unknown as CrystalAttrValue;
  },
  write(value, draft) {
    if (!Array.isArray(value))
      return 'behavior: expected an array of behavior entries';
    if (value.length > MAX_BEHAVIOR_ENTRIES_PER_NODE) {
      return `behavior: at most ${MAX_BEHAVIOR_ENTRIES_PER_NODE} entries`;
    }
    const entries: BehaviorEntry[] = [];
    const ids = new Set<string>();
    for (const [index, raw] of value.entries()) {
      const repaired = diagnoseBehaviorEntry(raw);
      if (!repaired.ok)
        return `behavior: entry ${index} is not a valid behavior entry — ${repaired.reason}`;
      const [repair] = repaired.repairs;
      if (repair !== undefined)
        return `behavior: entry ${index} ${repair.message}`;
      const { entry } = repaired;
      if (ids.has(entry.id))
        return `behavior: duplicate entry id "${entry.id}"`;
      ids.add(entry.id);
      entries.push(entry);
    }
    // An empty list is normalized to no component: `read` prints nothing for
    // one, so creating it would break `parse(print(doc)) === doc`.
    if (entries.length === 0) delete draft.behavior;
    else draft.behavior = { entries };
    return undefined;
  },
};
