import { fc, it } from '@fast-check/vitest';
import { describe, expect } from 'vitest';
import * as Y from 'yjs';
import { VariableStore } from '../../../src/variables/VariableStore';
import type {
  TokenSetStatus,
  Variable,
  VariableId,
} from '../../../src/variables/types';

function freshStore() {
  const ydoc = new Y.Doc();
  return new VariableStore(
    ydoc,
    ydoc.getMap('tokenSets'),
    ydoc.getMap('themes'),
    ydoc.getMap('themeGroups'),
    ydoc.getMap('activeThemes'),
    ydoc.getMap('tokenSetStatuses'),
    Symbol('token-set-cascade-test'),
  );
}

function token(kind: 'number' | 'string', source: string): Variable {
  return kind === 'number'
    ? { name: 'shared.path', type: 'number', value: { type: 'number', source } }
    : { name: 'shared.path', type: 'string', value: { type: 'string', source } };
}

const statusArb = fc.constantFrom<TokenSetStatus>(
  'enabled',
  'reference-only',
  'disabled',
);

it.prop([
  fc.shuffledSubarray(['a', 'b', 'c'], { minLength: 3, maxLength: 3 }),
  fc.tuple(statusArb, statusArb, statusArb),
  fc.tuple(fc.boolean(), fc.boolean(), fc.boolean()),
])(
  'uses the last participating Set as the whole Token definition for every order, status, and type',
  (order, statuses, stringKinds) => {
    const store = freshStore();
    const ids = ['a', 'b', 'c'] as const;
    for (const [index, id] of ids.entries()) {
      store.addSet({ id, name: id.toUpperCase(), variables: {} });
      const variableId = `token-${id}` as VariableId;
      const kind = stringKinds[index] ? 'string' : 'number';
      expect(
        store.setVariable(id, variableId, {
          ...token(kind, String(index + 1)),
          id: variableId,
          setId: id,
          path: 'shared.path',
        }),
      ).toMatchObject({ ok: true });
      store.setTokenSetStatus(id, statuses[index]!);
    }
    expect(store.reorderSets(order)).toEqual({ ok: true });

    const winner = [...order]
      .reverse()
      .find((id) => statuses[ids.indexOf(id as (typeof ids)[number])] !== 'disabled');
    const flat = store.getFlatContext().get('shared.path');
    if (!winner) {
      expect(flat).toBeUndefined();
      expect(store.getEnabledPaths().has('shared.path')).toBe(false);
      return;
    }
    const winnerIndex = ids.indexOf(winner as (typeof ids)[number]);
    const winnerStatus = statuses[winnerIndex]!;
    expect(flat).toMatchObject({
      id: `token-${winner}`,
      type: stringKinds[winnerIndex] ? 'string' : 'number',
    });
    expect(store.getEnabledPaths().has('shared.path')).toBe(
      winnerStatus === 'enabled',
    );
  },
);

describe('Token Set reorder preflight', () => {
  it.each([
    [['a', 'a', 'c'], 'DuplicateSet'],
    [['a', 'b'], 'MissingSet'],
    [['a', 'b', 'foreign'], 'UnknownSet'],
  ] as const)('fails closed for %j', (order, reason) => {
    const store = freshStore();
    store.addSet({ id: 'a', name: 'A', variables: {} });
    store.addSet({ id: 'b', name: 'B', variables: {} });
    store.addSet({ id: 'c', name: 'C', variables: {} });

    expect(store.reorderSets(order)).toMatchObject({ ok: false, reason });
    expect(store.getSetOrder()).toEqual(['a', 'b', 'c']);
  });
});

const tokenPathArb = fc
  .array(fc.constantFrom('alpha', 'beta', 'gamma', 'delta'), {
    minLength: 1,
    maxLength: 4,
  })
  .map((segments) => segments.join('.'));

it.prop([tokenPathArb])(
  'enforces path uniqueness per Set while allowing the same path and a different type across Sets',
  (path) => {
    const store = freshStore();
    store.addSet({ id: 'left', name: 'Left', variables: {} });
    store.addSet({ id: 'right', name: 'Right', variables: {} });
    const leftId = 'token-left' as VariableId;
    const rightId = 'token-right' as VariableId;
    const renameId = 'token-rename' as VariableId;

    expect(
      store.setVariable('left', leftId, {
        ...token('number', '1'),
        id: leftId,
        setId: 'left',
        path,
      }),
    ).toMatchObject({ ok: true });
    expect(
      store.setVariable('right', rightId, {
        ...token('string', 'same path, other type'),
        id: rightId,
        setId: 'right',
        path,
      }),
    ).toMatchObject({ ok: true });

    expect(
      store.setVariable('right', 'token-duplicate' as VariableId, {
        ...token('number', '2'),
        id: 'token-duplicate' as VariableId,
        setId: 'right',
        path,
      }),
    ).toMatchObject({ ok: false, reason: 'VariableNameConflict' });
    expect(store.getSet('right')?.variables.size).toBe(1);

    const otherPath = `${path}.other`;
    expect(
      store.setVariable('right', renameId, {
        ...token('number', '3'),
        id: renameId,
        setId: 'right',
        path: otherPath,
      }),
    ).toMatchObject({ ok: true });
    expect(store.renameVariable(renameId, otherPath, path)).toMatchObject({
      ok: false,
      reason: 'VariableNameConflict',
    });
    expect(store.getVariable(renameId)?.path).toBe(otherPath);

    expect(
      store.moveVariable({
        variableId: leftId,
        expectedSource: { setId: 'left', path },
        destination: { setId: 'right', path },
      }),
    ).toMatchObject({ ok: false, reason: 'VariableNameConflict' });
    expect(store.getVariable(leftId)).toMatchObject({ setId: 'left', path });
    expect(store.getVariable(rightId)).toMatchObject({
      setId: 'right',
      path,
      type: 'string',
    });
  },
);
