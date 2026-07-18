import { describe, expect, it, vi } from 'vitest';
import * as Y from 'yjs';
import {
  parseVariableId,
  VariableStore,
  type VariableStoreChange,
} from '../../src/variables';

const ORIGIN = Symbol('variable-event-test');

function freshStore() {
  const ydoc = new Y.Doc();
  const store = new VariableStore(
    ydoc,
    ydoc.getMap('sets'),
    ydoc.getMap('modes'),
    ydoc.getMap('collections'),
    ydoc.getMap('activeModes'),
    ydoc.getMap('setStatuses'),
    ORIGIN,
  );
  return { store };
}

function setNumber(
  store: VariableStore,
  rawId: string,
  path: string,
  source: string,
): void {
  const variableId = parseVariableId(rawId);
  expect(
    store.setVariable('set', variableId, {
      id: variableId,
      setId: 'set',
      path,
      name: path,
      type: 'number',
      value: { type: 'number', source },
    }),
  ).toEqual({ ok: true });
}

describe('VariableStore change events', () => {
  it('reports one precise variable change and its reverse-transitive affected paths', () => {
    const { store } = freshStore();
    store.addSet({ id: 'set', name: 'Set', variables: {} });
    setNumber(store, 'primitive-id', 'primitive', '4');
    setNumber(store, 'semantic-id', 'semantic', '{primitive} * 2');
    setNumber(store, 'component-id', 'component', '{semantic} + 1');
    const listener = vi.fn<(change: VariableStoreChange) => void>();
    store.subscribe(listener);

    setNumber(store, 'primitive-id', 'primitive', '8');

    expect(listener).toHaveBeenCalledTimes(1);
    const change = listener.mock.calls[0]![0];
    expect(change.variableChanges).toEqual([
      {
        kind: 'changed',
        variableId: parseVariableId('primitive-id'),
        previousSetId: 'set',
        previousPath: 'primitive',
        setId: 'set',
        path: 'primitive',
      },
    ]);
    expect(change.changedSetIds).toEqual(['set']);
    expect(change.affectedPaths).toEqual(['primitive', 'semantic', 'component']);
    expect(change.resolutionContextChanged).toBe(false);
    expect(change.origins).toEqual([ORIGIN]);
    expect(Object.isFrozen(change)).toBe(true);
    expect(Object.isFrozen(change.variableChanges)).toBe(true);
    expect(Object.isFrozen(change.affectedPaths)).toBe(true);
  });

  it('reports exact active-mode and set-status context changes', () => {
    const { store } = freshStore();
    store.addSet({ id: 'light-set', name: 'Light', variables: {} });
    store.addSet({ id: 'dark-set', name: 'Dark', variables: {} });
    store.addVariableMode({
      id: 'light-mode',
      name: 'Light',
      group: 'Theme',
      selectedSets: [
        { setId: 'light-set', status: 'enabled' },
        { setId: 'dark-set', status: 'disabled' },
      ],
    });
    store.addVariableMode({
      id: 'dark-mode',
      name: 'Dark',
      group: 'Theme',
      selectedSets: [
        { setId: 'light-set', status: 'disabled' },
        { setId: 'dark-set', status: 'enabled' },
      ],
    });
    store.addVariableCollection({
      id: 'theme',
      name: 'Theme',
      modeIds: ['light-mode', 'dark-mode'],
    });
    store.setActiveVariableMode('theme', 'light-mode');
    const changes: VariableStoreChange[] = [];
    store.subscribe((change) => changes.push(change));

    store.setActiveVariableMode('theme', 'dark-mode');

    expect(changes.flatMap((change) => change.activeModeChanges)).toEqual([
      {
        collectionId: 'theme',
        previousModeId: 'light-mode',
        modeId: 'dark-mode',
      },
    ]);
    expect(
      [...new Set(changes.flatMap((change) => change.changedSetStatusIds))].sort(),
    ).toEqual(['dark-set', 'light-set']);
    expect(changes.every((change) => change.resolutionContextChanged)).toBe(true);
    expect(changes.flatMap((change) => change.variableChanges)).toEqual([]);
  });

  it('coalesces a full import into one deterministic summary event', () => {
    const { store } = freshStore();
    const listener = vi.fn<(change: VariableStoreChange) => void>();
    store.subscribe(listener);

    store.applyImportPlan({
      baseFontSize: 18,
      sets: [
        {
          id: 'set',
          name: 'Set',
          variables: {
            imported: {
              id: parseVariableId('imported'),
              setId: 'set',
              path: 'imported',
              name: 'imported',
              type: 'number',
              value: { type: 'number', source: '2' },
            },
          },
        },
      ],
      modes: [],
      collections: [],
      activeModes: new Map(),
      setStatuses: new Map(),
    });

    expect(listener).toHaveBeenCalledTimes(1);
    expect(listener.mock.calls[0]![0]).toMatchObject({
      changedSetIds: ['set'],
      baseFontSizeChanged: true,
      affectedPaths: ['imported'],
      resolutionContextChanged: true,
    });
  });
});
