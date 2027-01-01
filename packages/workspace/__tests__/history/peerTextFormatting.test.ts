import { describe, expect, it, vi } from 'vitest';

vi.hoisted(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
});

import {
  createWorlds,
  destroyWorlds,
  runAction,
  type Action,
} from './invariants/_historyWorlds';

const bold = (on: boolean) =>
  ({ kind: 'textBold', target: 'n2', bold: on }) as const;

const UNDONE: [string, Action[]][] = [
  [
    'one action',
    [{ kind: 'local', edit: bold(true) }, { kind: 'pull' }, { kind: 'undo' }],
  ],
  [
    'two actions',
    [
      { kind: 'local', edit: bold(true) },
      { kind: 'wait', ms: 1000 },
      { kind: 'local', edit: bold(false) },
      { kind: 'pull' },
      { kind: 'undo' },
      { kind: 'undo' },
    ],
  ],
];

describe.each([
  { local: 1, remote: 2 },
  { local: 2, remote: 1 },
])(
  'undo of a text format another person gave the same words, as client $local',
  (clientIds) => {
    it.each(UNDONE)('leaves theirs: %s', async (_, steps) => {
      const { yjs, history } = await createWorlds(clientIds);
      try {
        await runAction(history, { kind: 'remote', edit: bold(true) });
        for (const step of steps) await runAction(history, step);
        await runAction(history, { kind: 'push' });

        for (const doc of [history.local, history.remote])
          expect(
            doc.getPages()[0]!.sceneGraph.readTextBody('n2'),
          ).toMatchObject({
            content: [
              {
                content: [
                  {
                    text: 'hello',
                    marks: [{ type: 'fontWeight', attrs: { value: 700 } }],
                  },
                ],
              },
            ],
          });
      } finally {
        await destroyWorlds(yjs, history);
      }
    });
  },
);
