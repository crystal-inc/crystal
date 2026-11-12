import { decodeSnapshot, encodeSnapshot } from '@repo/document-ops';
import {
  decodeCompactWorkspaceCapture,
  encodeCompactWorkspaceCapture,
} from '../../compact/compactWorkspaceSnapshot';
import type { DocumentMigration } from '../types';

/** Historical literals of this transition; never the current model's values. */
const META = 'meta';
const STORE_VERSION = 'storeVersion';
const FROM_VERSION = 5;
const TO_VERSION = 6;

/**
 * Schema 6 introduces document programs as their own compact entity kind. A
 * schema-5 document holds none, so the only change is the meta entity's
 * version: a released 1.0.0 client then refuses the document instead of
 * dropping programs it cannot read (owner decision, forced update).
 *
 * Only committed state changes. Pending batches and resource bytes pass
 * through untouched and the head sequence is kept: the state is settled at
 * its own head before and after the write, so the new cell is an ordinary
 * snapshot cell that any later batch beats. A document already at 6 is
 * returned unchanged.
 */
export const programsCompactV6: DocumentMigration = {
  id: 'compact-006-programs',
  fromVersion: FROM_VERSION,
  toVersion: TO_VERSION,
  migrate(source) {
    const capture = decodeCompactWorkspaceCapture(source);
    const state = decodeSnapshot(capture.committed);
    if (!state.exists(META, META))
      throw new Error('Expected a workspace meta entity');
    const version = state.get(META, META, STORE_VERSION);
    if (version === TO_VERSION) return source;
    if (version !== FROM_VERSION)
      throw new Error(`Expected workspace schema ${FROM_VERSION}`);
    const head = state.headSeq;
    state.settle(head);
    state.mergeSet(state.record(META, META), STORE_VERSION, TO_VERSION, {
      seq: head,
      op: 0,
    });
    state.settle(head);
    return encodeCompactWorkspaceCapture({
      ...capture,
      committed: encodeSnapshot(state),
    });
  },
};
