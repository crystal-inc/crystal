/**
 * fast-check arbitraries for the history differential test: local and
 * remote edits over a small fixed id pool (so actions keep hitting the same
 * entities), atomic / coalesced / rolled-back actions, undo, redo, time and
 * sync windows.
 */
import fc from 'fast-check';
import {
  ALL_IDS,
  LOCAL_IDS,
  PAGE_IDS,
  REMOTE_IDS,
  SET_IDS,
  TOKEN_IDS,
  type Action,
  type Edit,
} from './_historyWorlds';

// Seeded entities first, so most edits land on something that exists.
const target = fc.oneof(
  { arbitrary: fc.constantFrom('n0', 'n1', 'n2', 'n3' as const), weight: 3 },
  { arbitrary: fc.constantFrom(...ALL_IDS), weight: 1 },
);
const value = fc.integer({ min: 1, max: 1_000_000 });
const word = fc.stringMatching(/^[a-z]{1,4}$/);

function edits(ids: readonly (typeof ALL_IDS)[number][]): fc.Arbitrary<Edit> {
  const own = fc.constantFrom(...ids);
  return fc.oneof(
    {
      arbitrary: fc.record({
        kind: fc.constant('addRect' as const),
        id: own,
        parent: fc.option(target, { nil: null }),
      }),
      weight: 4,
    },
    {
      arbitrary: fc.record({
        kind: fc.constant('addText' as const),
        id: own,
        text: word,
      }),
      weight: 2,
    },
    {
      arbitrary: fc.record({
        kind: fc.constant('move' as const),
        target,
        x: value,
      }),
      weight: 4,
    },
    {
      arbitrary: fc.record({
        kind: fc.constant('rename' as const),
        target,
        name: word,
      }),
      weight: 2,
    },
    {
      arbitrary: fc.record({
        kind: fc.constant('reparent' as const),
        target,
        parent: fc.option(target, { nil: null }),
      }),
      weight: 2,
    },
    {
      arbitrary: fc.record({
        kind: fc.constant('addFill' as const),
        target,
        color: value,
      }),
      weight: 2,
    },
    {
      arbitrary: fc.record({
        kind: fc.constant('editFill' as const),
        target,
        color: value,
      }),
      weight: 2,
    },
    {
      arbitrary: fc.record({
        kind: fc.constant('replaceFills' as const),
        target,
        color: value,
      }),
      weight: 1,
    },
    {
      arbitrary: fc.record({ kind: fc.constant('remove' as const), target }),
      weight: 1,
    },
    {
      arbitrary: fc.record({
        kind: fc.constant('textSet' as const),
        target: fc.constantFrom('n2' as const, 'n4' as const),
        text: word,
      }),
      weight: 1,
    },
    {
      arbitrary: fc.record({
        kind: fc.constant('textBold' as const),
        target: fc.constantFrom('n2' as const, 'n4' as const),
        bold: fc.boolean(),
      }),
      weight: 2,
    },
    {
      arbitrary: fc.record({
        kind: fc.constant('type' as const),
        target: fc.constantFrom('n2' as const, 'n4' as const, 'r0' as const),
        chars: word,
        at: fc.nat(6),
      }),
      weight: 4,
    },
    {
      arbitrary: fc.record({
        kind: fc.constant('addPage' as const),
        id: fc.constantFrom(...PAGE_IDS),
      }),
      weight: 1,
    },
    {
      arbitrary: fc.record({
        kind: fc.constant('renamePage' as const),
        id: fc.constantFrom(...PAGE_IDS),
        name: word,
      }),
      weight: 1,
    },
    {
      arbitrary: fc.record({
        kind: fc.constant('removePage' as const),
        id: fc.constantFrom(...PAGE_IDS),
      }),
      weight: 1,
    },
    {
      arbitrary: fc.record({
        kind: fc.constant('pageNode' as const),
        id: fc.constantFrom(...PAGE_IDS),
        x: value,
      }),
      weight: 1,
    },
    {
      arbitrary: fc.record({
        kind: fc.constant('addSet' as const),
        id: fc.constantFrom(...SET_IDS),
      }),
      weight: 1,
    },
    {
      arbitrary: fc.record({
        kind: fc.constant('renameSet' as const),
        id: fc.constantFrom(...SET_IDS),
        name: word,
      }),
      weight: 1,
    },
    {
      arbitrary: fc.record({
        kind: fc.constant('setToken' as const),
        set: fc.constantFrom(...SET_IDS),
        token: fc.constantFrom(...TOKEN_IDS),
        value,
      }),
      weight: 2,
    },
    {
      arbitrary: fc.record({
        kind: fc.constant('removeToken' as const),
        token: fc.constantFrom(...TOKEN_IDS),
      }),
      weight: 1,
    },
    {
      arbitrary: fc.record({
        kind: fc.constant('meta' as const),
        size: fc.integer({ min: 8, max: 64 }),
      }),
      weight: 1,
    },
  );
}

const localEdit = edits(LOCAL_IDS);
const remoteEdit = edits(REMOTE_IDS);

export const action: fc.Arbitrary<Action> = fc.oneof(
  {
    arbitrary: fc.record({
      kind: fc.constant('local' as const),
      edit: localEdit,
    }),
    weight: 8,
  },
  {
    arbitrary: fc.record({
      kind: fc.constant('atomic' as const),
      edits: fc.array(localEdit, { minLength: 1, maxLength: 4 }),
    }),
    weight: 3,
  },
  {
    arbitrary: fc.record({
      kind: fc.constant('failing' as const),
      edits: fc.array(localEdit, { minLength: 1, maxLength: 3 }),
    }),
    weight: 1,
  },
  {
    arbitrary: fc.record({
      kind: fc.constant('raw' as const),
      edit: localEdit,
    }),
    weight: 3,
  },
  {
    arbitrary: fc.record({
      kind: fc.constant('editing' as const),
      target: fc.option(target, { nil: null }),
    }),
    weight: 1,
  },
  { arbitrary: fc.constant({ kind: 'undo' as const }), weight: 8 },
  { arbitrary: fc.constant({ kind: 'redo' as const }), weight: 4 },
  {
    arbitrary: fc.record({
      kind: fc.constant('wait' as const),
      ms: fc.constantFrom(50, 300, 700),
    }),
    weight: 2,
  },
  {
    arbitrary: fc.record({
      kind: fc.constant('remote' as const),
      edit: remoteEdit,
    }),
    weight: 4,
  },
  { arbitrary: fc.constant({ kind: 'pull' as const }), weight: 3 },
  { arbitrary: fc.constant({ kind: 'push' as const }), weight: 3 },
);
