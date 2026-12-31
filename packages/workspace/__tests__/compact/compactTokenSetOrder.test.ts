import { afterEach, describe, expect, it } from 'vitest';
import {
  decodeSnapshot,
  encodeSnapshot,
  SYS_TOMBSTONE,
} from '@repo/document-ops';
import { CompactDocument, CompactTokenMirror } from '@repo/engine/compact';
import {
  parseTokenId,
  serializeTokenStore,
  type Token,
} from '@repo/engine/tokens';
import { CompactLoopbackServer, type WorkspaceDoc } from '../../src';
import { importTokenStore } from '../../src/operations/tokens';
import { WorkspaceTesting } from '../../src/testing';

const TOKEN = parseTokenId('t1');
const settle = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

function token(
  setId: string,
  description: string,
): Token & { readonly path: string } {
  return {
    id: TOKEN,
    setId,
    path: 'space.s',
    name: 'space.s',
    type: 'dimension',
    value: { type: 'dimension', source: '4px' },
    description,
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
    await settle();
    const snapshot = encodeSnapshot(seed.compactDocument!.committed, {
      clocks: true,
    });
    const server = new CompactLoopbackServer({
      state: decodeSnapshot(snapshot),
      autoFlush: false,
    });
    const flush = async () => {
      await settle();
      server.flush();
      await settle();
    };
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
    const put = (setId: string, description: string) => () =>
      expect(store.setToken(setId, TOKEN, token(setId, description)).ok).toBe(
        true,
      );
    const drop = () => void store.removeToken(TOKEN);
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
    await act(put('A', 'original'));
    const exported = JSON.parse(JSON.stringify(serializeTokenStore(store)));
    /** The tokens everyone holds, after checking that nothing was refused, that
     * both clients match the server and that it keeps no token they hide. */
    const contents = () => {
      expect(server.rejections).toEqual([]);
      const state = server.state!;
      const mirror = new CompactTokenMirror(
        new CompactDocument(state.clone(), { clientID: 9 }),
      );
      const held = serializeTokenStore(mirror.tokenStore);
      mirror.destroy();
      expect(serializeTokenStore(store)).toEqual(held);
      expect(serializeTokenStore(peer.tokenStore)).toEqual(held);
      const live = [...state.entities.token.keys()].filter(
        (id) => state.get('token', id, SYS_TOMBSTONE) !== true,
      );
      expect(live.sort()).toEqual(Object.keys(held.tokens).sort());
      return held;
    };
    const undo = async () => {
      await doc.undo.undo();
      await flush();
    };
    const redo = async () => {
      await doc.undo.redo();
      await flush();
    };
    return {
      doc,
      peer,
      server,
      flush,
      contents,
      act,
      put,
      drop,
      add,
      remove,
      move,
      undo,
      redo,
      load: async (mode: 'append' | 'replace') => {
        const result = await importTokenStore(doc, {
          format: 'native',
          mode,
          input: exported,
        });
        expect(result.ok).toBe(true);
        await flush();
      },
      /** Everyone holds `sets`, and the token in `owner`. */
      expectState: (sets: string[], owner: string | undefined) => {
        const held = contents();
        expect(held.tokenSetOrder).toEqual(sets);
        expect(held.tokens[TOKEN]?.tokenSetId).toBe(owner);
      },
      /** Run one action; undo, redo and undo again give the exact contents. */
      roundTrip: async (...steps: (() => void)[]) => {
        const before = contents();
        await act(...steps);
        const after = contents();
        await undo();
        expect(contents()).toEqual(before);
        await redo();
        expect(contents()).toEqual(after);
        await undo();
        expect(contents()).toEqual(before);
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
    await t.act(t.put('B', 'reused'));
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

  it.each(['A', 'C'])(
    'restores the original token after another with its id moved to %s',
    async (destination) => {
      const t = await setup();
      await t.act(t.add('C'));
      await t.roundTrip(
        t.drop,
        t.put('B', 'replacement'),
        t.move('B', destination),
        t.remove('B'),
      );
      t.expectState(['A', 'B', 'C'], 'A');
    },
  );

  it('restores a token removed with a set the same action added', async () => {
    const t = await setup();
    await t.roundTrip(t.add('C'), t.move('A', 'C'), t.remove('C'));
    t.expectState(['A', 'B'], 'A');
  });

  it('restores a token removed with a set the same action added again', async () => {
    const t = await setup();
    await t.roundTrip(
      t.remove('B'),
      t.add('B'),
      t.move('A', 'B'),
      t.remove('B'),
    );
    t.expectState(['A', 'B'], 'A');
  });

  it('keeps a token a peer restored and edited when a refused import is undone', async () => {
    const t = await setup();
    const { tokenStore } = t.peer;
    await t.act(t.drop, t.add('C'));
    // Both are accepted, which leaves the token hidden under the deleted C.
    await t.doc.atomic('Edit', t.put('C', 'original'));
    await t.peer.atomic('Edit', () => tokenStore.removeSet('C'));
    await t.flush();
    await t.act(() => t.doc.tokenStore.updateSet('B', { name: 'Renamed' }));
    // The import meets a Set the peer has just deleted.
    await t.peer.atomic('Edit', () => tokenStore.removeSet('A'));
    await t.load('replace');
    expect(t.server.rejections).toHaveLength(1);
    await t.peer.undo.undo();
    await t.peer.undo.undo();
    await t.peer.atomic('Edit', () =>
      tokenStore.setToken('C', TOKEN, token('C', 'new edits')),
    );
    await t.flush();
    await t.undo();
    for (const doc of [t.doc, t.peer])
      expect(doc.tokenStore.getToken(TOKEN)?.description).toBe('new edits');
  });

  it('undoes and redoes ungrouping pages', async () => {
    const t = await setup();
    const group = t.doc.addPageGroup('Group', 'blue', [
      t.doc.getPages()[0]!.id,
      t.doc.addPage('Two'),
    ]);
    await t.flush();
    const expectGroups = (id: string | null) => {
      expect(t.server.rejections).toEqual([]);
      for (const doc of [t.doc, t.peer])
        expect(doc.getPages().map((page) => page.groupId)).toEqual([id, id]);
    };
    expectGroups(group);
    await t.act(() => t.doc.ungroupPageGroup(group));
    expectGroups(null);
    await t.undo();
    expectGroups(group);
    await t.redo();
    expectGroups(null);
  });
});
