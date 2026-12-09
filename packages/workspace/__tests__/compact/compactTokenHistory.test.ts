import { describe, expect, it } from 'vitest';
import { mergeYjsTextChanges } from '@repo/engine/history';
import {
  attachCompactHistoryRecorder,
  CompactDocument,
  CompactHistoryTarget,
  CompactTokenMirror,
} from '@repo/engine/compact';
import { parseTokenId } from '@repo/engine/tokens';
import { HistoryManager } from '../../src/history/HistoryManager';

describe('compact token history', () => {
  it('undoes and redoes TokenStore writes made through the mirror', () => {
    const doc = new CompactDocument(undefined, { clientID: 3 });
    const origin = { kind: 'tokens' };
    const mirror = new CompactTokenMirror(doc, { origin });
    let now = 0;
    const target = new CompactHistoryTarget(doc);
    const history = new HistoryManager({
      mergeText: mergeYjsTextChanges,
      target,
      now: () => (now += 1000),
    });
    attachCompactHistoryRecorder(doc, {
      onBatch: (batch, change) => {
        if (change.provenance.origin === history.origin)
          history.recordHistory(batch);
        else if (change.provenance.origin === origin && batch.steps.length > 0)
          history.recordTracked(batch);
      },
    });
    const store = mirror.tokenStore;
    const id = parseTokenId('t1');
    store.addSet({ id: 's1', name: 'Base', tokens: {} });
    store.setToken('s1', id, {
      id,
      setId: 's1',
      path: 'space.s',
      name: 'space.s',
      type: 'dimension',
      value: { type: 'dimension', source: '4px' },
    } as never);
    store.renameToken(id, 'space.s', 'space.m');
    expect(store.getToken(id)?.path).toBe('space.m');

    history.undo(target);
    expect(store.getToken(id)?.path).toBe('space.s');
    history.undo(target);
    expect(store.getToken(id)).toBeUndefined();
    history.undo(target);
    expect(store.getSet('s1')).toBeUndefined();

    history.redo(target);
    history.redo(target);
    expect(store.getToken(id)?.path).toBe('space.s');
    history.redo(target);
    expect(store.getToken(id)?.path).toBe('space.m');
    expect(doc.isLive('token', id)).toBe(true);
    mirror.destroy();
  });
});
