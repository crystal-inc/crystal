import { describe, expect, it } from 'vitest';
import * as Y from 'yjs';
import { VariableStore } from '../../src/variables/VariableStore';

function openStore() {
  const ydoc = new Y.Doc();
  const yStatuses = ydoc.getMap<string>('tokenSetStatuses');
  const store = new VariableStore(
    ydoc,
    ydoc.getMap<Y.Map<unknown>>('tokenSets'),
    ydoc.getMap<Y.Map<unknown>>('themes'),
    ydoc.getMap<Y.Map<unknown>>('themeGroups'),
    ydoc.getMap<string>('activeThemes'),
    yStatuses,
    { kind: 'test' },
  );
  return { store, yStatuses };
}

describe('Token Set status', () => {
  /**
   * There is ONE spelling. `reference-only` is what the API answers and what
   * the Y.Map holds — the encode/decode pair that used to translate a runtime
   * `'source'` into a persisted `'reference-only'` is gone, so the persisted
   * value is asserted directly rather than through a second reader that could
   * agree with the writer while both were wrong.
   */
  it('reads back the exact status it persisted', () => {
    const { store, yStatuses } = openStore();
    store.addSet({ id: 'primitives', name: 'Primitives', variables: {} });

    expect(store.getTokenSetStatus('primitives')).toBe('enabled');
    expect(yStatuses.get('primitives')).toBeUndefined();

    store.setTokenSetStatus('primitives', 'reference-only');

    expect(store.getTokenSetStatus('primitives')).toBe('reference-only');
    expect(yStatuses.get('primitives')).toBe('reference-only');
  });
});
