import {
  diff,
  print,
  type CrystalDocument,
  type CrystalAttrValue,
  type CrystalPatchOp,
  type CrystalProjection,
} from '@repo/crystal-format';
import type { WorkspaceDoc } from '@repo/workspace';
import { observeWorkspaceActions } from '@/features/editor/core/workspace/workspaceActionEvents';
import { attrUnidiff } from './unidiff';

export const RECENT_EDIT_WINDOW_MS = 10_000;
const MAX_RECORDS = 8;
export const AUTOCOMPLETE_ACTION_LABEL = 'Autocomplete';

export interface EditRecord {
  readonly at: number;
  readonly pageId: string;
  readonly nodeIds: readonly string[];
  readonly attrs: readonly string[];
  readonly changes: readonly {
    nodeId: string;
    attr: string;
    before: CrystalAttrValue | undefined;
    after: CrystalAttrValue | undefined;
  }[];
  readonly unidiff: string;
}

export interface EditHistoryBuffer {
  /** Records committed within `RECENT_EDIT_WINDOW_MS` of `now`, oldest first. */
  recent(now?: number): readonly EditRecord[];
  /** `nodeId:attr` keys the user has authored on `pageId` — never overwritten by a suggestion. */
  authoredKeys(pageId: string): ReadonlySet<string>;
  markAuthored(pageId: string, nodeId: string, attr: string): void;
  reset(): void;
  dispose(): void;
}

interface Deps {
  doc: WorkspaceDoc;
  projection: CrystalProjection;
  now?: () => number;
}

type EditOp = Extract<CrystalPatchOp, { op: 'set' | 'text' }>;

/**
 * The user's recent committed attribute edits, as unidiffs, plus the attributes
 * they have authored. `started` is published inside the atomic before the action
 * body runs and `committed` after it commits; `CrystalProjection` observes the
 * graph synchronously, so the two `current()` snapshots bracket exactly one action.
 */
export function createEditHistoryBuffer(deps: Deps): EditHistoryBuffer {
  const now = deps.now ?? (() => Date.now());
  let records: EditRecord[] = [];
  const authored = new Map<string, Set<string>>();
  const opened = new Map<object, CrystalDocument>();

  const markAuthored = (pageId: string, nodeId: string, attr: string): void => {
    const set = authored.get(pageId) ?? new Set<string>();
    authored.set(pageId, set);
    set.add(`${nodeId}:${attr}`);
  };

  const record = (
    label: string,
    from: CrystalDocument,
    to: CrystalDocument,
  ): void => {
    // The accept itself is not the user's authoring: it neither protects attributes nor feeds the next prompt.
    if (label === AUTOCOMPLETE_ACTION_LABEL) return;
    const edits = diff(from, to).filter(
      (op): op is EditOp => op.op === 'set' || op.op === 'text',
    );
    if (edits.length === 0) return;
    const beforeText = print(from);
    const afterText = print(to);
    const nodeIds: string[] = [];
    const attrs = new Set<string>();
    const changes: EditRecord['changes'][number][] = [];
    const lines: string[] = [];
    let pageId: string | null = null;
    for (const op of edits) {
      const a = from.nodes.get(op.id);
      const b = to.nodes.get(op.id);
      if (!a || !b) continue;
      pageId ??= b.pageId;
      nodeIds.push(op.id);
      const changed =
        op.op === 'text' ? ['text'] : [...Object.keys(op.attrs), ...op.unset];
      for (const attr of changed) {
        attrs.add(attr);
        markAuthored(b.pageId, op.id, attr);
        if (op.op === 'set')
          changes.push({
            nodeId: op.id,
            attr,
            before: a.attrs[attr],
            after: b.attrs[attr],
          });
      }
      const change = attrUnidiff(beforeText, afterText, a, b);
      if (change) lines.push(change);
    }
    if (pageId === null || lines.length === 0) return;
    records.push({
      at: now(),
      pageId,
      nodeIds,
      attrs: [...attrs],
      changes,
      unidiff: lines.join('\n'),
    });
    if (records.length > MAX_RECORDS)
      records = records.slice(records.length - MAX_RECORDS);
  };

  const stop = observeWorkspaceActions(deps.doc, (event) => {
    if (event.phase === 'started') {
      opened.set(event.id, deps.projection.current());
      return;
    }
    const before = opened.get(event.id);
    opened.delete(event.id);
    if (!before || event.phase !== 'committed') return;
    record(event.label, before, deps.projection.current());
  });

  return {
    recent(at = now()) {
      return records.filter((entry) => at - entry.at <= RECENT_EDIT_WINDOW_MS);
    },
    authoredKeys(pageId) {
      return authored.get(pageId) ?? new Set<string>();
    },
    markAuthored,
    reset() {
      records = [];
      authored.clear();
      opened.clear();
    },
    dispose() {
      stop();
      records = [];
      authored.clear();
      opened.clear();
    },
  };
}
