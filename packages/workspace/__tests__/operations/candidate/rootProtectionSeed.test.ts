import { expect, it } from 'vitest';
import * as Y from 'yjs';
import { encodeRootProtectionSeed } from '../../../src/operations/candidate/rootProtectionSeed';
import { WorkspaceTesting } from '../../../src/testing';
import { inspectRawWorkspaceUpdateProtection } from '../../../src/operations/candidate/rawWorkspaceUpdateProtection';
function uint(value: number): number[] {
  const result: number[] = [];
  do {
    const byte = value % 128;
    value = Math.floor(value / 128);
    result.push(byte | (value ? 128 : 0));
  } while (value);
  return result;
}
it('bounds repeated overlapping GC range visits independently of distinct selected Items', () => {
  const source = new Y.Doc();
  const root = source.getMap('meta');
  for (let i = 0; i < 5000; i++) root.set(`key-${i}`, i);
  const originals = source.store.clients.get(source.clientID)!;
  const end = originals.at(-1)!.id.clock + originals.at(-1)!.length;
  const blocks: number[] = uint(100);
  for (let i = 0; i < 100; i++)
    blocks.push(
      ...uint(1),
      ...uint(source.clientID),
      ...uint(0),
      0,
      ...uint(end),
    );
  blocks.push(0);
  const update = Uint8Array.from(blocks);
  expect(Y.decodeUpdate(update).structs).toHaveLength(100);
  let reads = 0;
  const observed = new Proxy(originals, {
    get(target, key, receiver) {
      if (typeof key === 'string' && /^(0|[1-9][0-9]*)$/.test(key)) reads++;
      return Reflect.get(target, key, receiver);
    },
  });
  source.store.clients.set(source.clientID, observed);
  try {
    const seed = encodeRootProtectionSeed(source, Y.decodeUpdate(update));
    const measuredReads = reads;
    expect(Buffer.compare(seed, Y.encodeStateAsUpdate(source))).toBe(0);
    expect(measuredReads).toBeLessThan(300_000);
  } finally {
    source.store.clients.set(source.clientID, originals);
    source.destroy();
  }
});

it('rejects protected writes without exhausting the stack on a deeply nested base', async () => {
  const workspace = await WorkspaceTesting.open({
    workspaceId: 'deep-protected-base',
  });
  const attacker = new Y.Doc();
  try {
    workspace.ydoc.transact(() => {
      let current = workspace.ydoc.getMap('designAgentCommits');
      for (let depth = 0; depth < 6000; depth++) {
        const next = new Y.Map();
        current.set('next', next);
        current = next;
      }
    });
    const before = Y.encodeStateAsUpdate(workspace.ydoc);
    attacker.getMap('designAgentCommits').set('forged', true);
    expect(
      inspectRawWorkspaceUpdateProtection(
        workspace,
        Y.encodeStateAsUpdate(attacker),
      ),
    ).toMatchObject({
      ok: false,
      code: 'PROTECTED_ROOT_MUTATION',
    });
    expect(Buffer.compare(Y.encodeStateAsUpdate(workspace.ydoc), before)).toBe(
      0,
    );
  } finally {
    attacker.destroy();
    await workspace.destroy();
  }
});

it.each(['structs', 'deletes'] as const)(
  'preserves pending %s when the next update supplies its dependency',
  (kind) => {
    const source = new Y.Doc();
    const author = new Y.Doc();
    const replay = new Y.Doc();
    try {
      author.getMap('meta').set('dependency', 1);
      const dependency = Y.encodeStateAsUpdate(author);
      const vector = Y.encodeStateVector(author);
      if (kind === 'structs')
        author.getMap('designAgentCommits').set('must-still-be-seen', true);
      else author.getMap('meta').delete('dependency');
      Y.applyUpdate(source, Y.encodeStateAsUpdate(author, vector));
      const before = Y.encodeStateAsUpdate(source);
      const seed = encodeRootProtectionSeed(source, Y.decodeUpdate(dependency));
      Y.applyUpdate(replay, seed);
      Y.applyUpdate(replay, dependency);
      if (kind === 'structs')
        expect(
          replay.getMap('designAgentCommits').get('must-still-be-seen'),
        ).toBe(true);
      else expect(replay.getMap('meta').has('dependency')).toBe(false);
      expect(Buffer.compare(Y.encodeStateAsUpdate(source), before)).toBe(0);
    } finally {
      source.destroy();
      author.destroy();
      replay.destroy();
    }
  },
);
