import { afterEach, describe, expect, it } from 'vitest';
import { decodeSnapshot, encodeSnapshot } from '@repo/document-ops';
import {
  parseTokenId,
  serializeTokenStore,
  type Token,
} from '@repo/engine/tokens';
import { CompactLoopbackServer, type WorkspaceDoc } from '../../src';
import { importTokenStore } from '../../src/operations/tokens';
import { WorkspaceTesting } from '../../src/testing';

const TOKEN = parseTokenId('t1');
const flush = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

function token(setId: string): Token & { readonly path: string } {
  return {
    id: TOKEN,
    setId,
    path: 'space.s',
    name: 'space.s',
    type: 'dimension',
    value: { type: 'dimension', source: '4px' },
  };
}

/** The server validates every batch op by op: a Token is written or restored
 * only under a live Set, whichever Sets the same batch restores or removes. */
describe('token sets against a validating server', () => {
  const open: WorkspaceDoc[] = [];
  afterEach(async () => {
    await Promise.all(open.splice(0).map((doc) => doc.destroy()));
  });

  /** Sets A (holding the token) and B, on two clients of one server. */
  async function setup() {
    const workspaceId = 'token-set-order';
    const seed = await WorkspaceTesting.openCompact({ workspaceId });
    open.push(seed);
    await flush();
    const snapshot = encodeSnapshot(seed.compactDocument!.committed, {
      clocks: true,
    });
    const server = new CompactLoopbackServer({
      state: decodeSnapshot(snapshot),
    });
    const connect = async () => {
      const doc = await WorkspaceTesting.openCompact({
        workspaceId,
        compact: { transport: server, snapshot },
      });
      open.push(doc);
      return doc;
    };
    const doc = await connect();
    const peer = await connect();
    const store = doc.tokenStore;
    const act = async (...steps: (() => void)[]) => {
      await doc.atomic('Edit', () => steps.forEach((step) => step()));
      await flush();
    };
    const add = (id: string) => () =>
      void store.addSet({ id, name: id, tokens: {} });
    const remove = (id: string) => () => store.removeSet(id);
    const move = (from: string, to: string) => () =>
      expect(
        store.moveToken({
          tokenId: TOKEN,
          expectedSource: { setId: from, path: 'space.s' },
          destination: { setId: to, path: 'space.s' },
        }).ok,
      ).toBe(true);
    await act(add('A'));
    await act(add('B'));
    await act(() => void store.setToken('A', TOKEN, token('A')));
    const exported = JSON.parse(JSON.stringify(serializeTokenStore(store)));
    return {
      doc,
      act,
      add,
      remove,
      move,
      undo: async () => {
        await doc.undo.undo();
        await flush();
      },
      redo: async () => {
        await doc.undo.redo();
        await flush();
      },
      load: async (mode: 'append' | 'replace') => {
        const result = await importTokenStore(doc, {
          format: 'native',
          mode,
          input: exported,
        });
        expect(result.ok).toBe(true);
        await flush();
      },
      /** Nothing was refused, and both clients hold `sets` and the token in `owner`. */
      expectState: (sets: string[], owner: string | undefined) => {
        expect(server.rejections).toEqual([]);
        for (const { tokenStore } of [doc, peer]) {
          expect(tokenStore.getSetOrder()).toEqual(sets);
          expect(tokenStore.getToken(TOKEN)?.setId).toBe(owner);
        }
      },
    };
  }

  it('undoes and redoes the removal of a set with its tokens', async () => {
    const t = await setup();
    await t.act(t.remove('A'));
    t.expectState(['B'], undefined);
    await t.undo();
    t.expectState(['A', 'B'], 'A');
    await t.redo();
    t.expectState(['B'], undefined);
    await t.undo();
    t.expectState(['A', 'B'], 'A');
  });

  it('undoes and redoes a move out of a set removed in the same action', async () => {
    const t = await setup();
    await t.act(t.move('A', 'B'), t.remove('A'));
    t.expectState(['B'], 'B');
    await t.undo();
    t.expectState(['A', 'B'], 'A');
    await t.redo();
    t.expectState(['B'], 'B');
  });

  it('undoes and redoes a set replaced by a new one that takes its token', async () => {
    const t = await setup();
    await t.act(t.add('C'), t.move('A', 'C'), t.remove('A'));
    t.expectState(['B', 'C'], 'C');
    await t.undo();
    t.expectState(['A', 'B'], 'A');
    await t.redo();
    t.expectState(['B', 'C'], 'C');
  });

  it('undoes a set removed and created again under one id in one action', async () => {
    const t = await setup();
    await t.act(t.move('A', 'B'), t.remove('A'), t.add('A'), t.move('B', 'A'));
    await t.undo();
    t.expectState(['A', 'B'], 'A');
  });

  it('restores a token to its own set after its id was used in another', async () => {
    const t = await setup();
    await t.act(t.remove('A'));
    await t.act(() => void t.doc.tokenStore.setToken('B', TOKEN, token('B')));
    t.expectState(['B'], 'B');
    await t.act(t.remove('B'));
    await t.undo();
    t.expectState(['B'], 'B');
    await t.undo();
    await t.undo();
    t.expectState(['A', 'B'], 'A');
  });

  it('replaces the store when the token moved to a set the file does not have', async () => {
    const t = await setup();
    await t.act(t.add('C'));
    await t.act(t.move('A', 'C'));
    await t.load('replace');
    t.expectState(['A', 'B'], 'A');
    await t.undo();
    t.expectState(['A', 'B', 'C'], 'C');
    await t.redo();
    t.expectState(['A', 'B'], 'A');
  });

  it('undoes a replace that restored the set the token came from', async () => {
    const t = await setup();
    await t.act(t.add('C'));
    await t.act(t.move('A', 'C'));
    await t.act(t.remove('A'));
    await t.load('replace');
    t.expectState(['A', 'B'], 'A');
    await t.undo();
    t.expectState(['B', 'C'], 'C');
    await t.redo();
    t.expectState(['A', 'B'], 'A');
  });

  it('replaces the store after the set the token moved to was removed', async () => {
    const t = await setup();
    await t.act(t.add('C'));
    await t.act(t.move('A', 'C'));
    await t.act(t.remove('C'));
    await t.load('replace');
    t.expectState(['A', 'B'], 'A');
  });

  it('merges a file after every set was removed', async () => {
    const t = await setup();
    await t.act(t.add('C'));
    await t.act(t.move('A', 'C'));
    await t.act(t.remove('A'), t.remove('B'), t.remove('C'));
    await t.load('append');
    t.expectState(['A', 'B'], 'A');
  });
});
