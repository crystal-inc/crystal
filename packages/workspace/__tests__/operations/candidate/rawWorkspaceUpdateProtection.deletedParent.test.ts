import { expect, it } from 'vitest';
import * as Y from 'yjs';
import { WorkspaceTesting } from '../../../src/testing';
import { inspectRawWorkspaceUpdateProtection as guard } from '../../../src/operations/candidate/rawWorkspaceUpdateProtection';

function diff(doc: Y.Doc, change: () => void) {
  const before = Y.encodeStateVector(doc);
  doc.transact(change);
  return Y.encodeStateAsUpdate(doc, before);
}

it('settles edits to a collected subtree without resurrecting it or blocking later edits', async () => {
  const seed = await WorkspaceTesting.open({ workspaceId: 'gc-matrix' });
  const server = new Y.Doc();
  const client = new Y.Doc();
  Y.applyUpdate(server, Y.encodeStateAsUpdate(seed.ydoc));
  const child = new Y.Map();
  const text = new Y.Text('hello world');
  child.set('text', text);
  server.getMap('meta').set('child', child);
  Y.applyUpdate(client, Y.encodeStateAsUpdate(server));
  const localChild = client.getMap<Y.Map<unknown>>('meta').get('child')!;
  const inert = diff(client, () => {
    localChild.set('value', 42);
    (localChild.get('text') as Y.Text).insert(4, 'stale');
  });
  server.getMap('meta').delete('child');
  const workspace = await WorkspaceTesting.openFromUpdate(
    { workspaceId: 'gc-matrix' },
    Y.encodeStateAsUpdate(server),
  );
  const fresh = () => {
    const doc = new Y.Doc();
    Y.applyUpdate(doc, Y.encodeStateAsUpdate(server));
    return doc;
  };
  try {
    const unchanged = Y.encodeStateAsUpdate(workspace.ydoc);
    expect(guard(workspace, inert)).toEqual({ ok: true });
    const hostile = fresh();
    try {
      for (const [root, expected] of [
        ['designAgentCommits', 'PROTECTED_ROOT_MUTATION'],
        ['unknown', 'UNKNOWN_WORKSPACE_ROOT'],
      ] as const) {
        const attack = diff(hostile, () =>
          hostile.getMap(root).set('forged', true),
        );
        expect(guard(workspace, Y.mergeUpdates([inert, attack]))).toMatchObject(
          { ok: false, code: expected },
        );
      }
      const badType = new Y.Doc();
      try {
        badType.getArray('images').push(['sequence']);
        expect(
          guard(
            workspace,
            Y.mergeUpdates([inert, Y.encodeStateAsUpdate(badType)]),
          ),
        ).toMatchObject({ ok: false, code: 'INCOMPATIBLE_WORKSPACE_ROOT' });
      } finally {
        badType.destroy();
      }
    } finally {
      hostile.destroy();
    }
    const gap = fresh();
    try {
      gap.getMap('meta').set('withheld', 'clock-zero');
      const future = diff(gap, () =>
        gap.getMap('meta').set('later', 'clock-one'),
      );
      expect(guard(workspace, Y.mergeUpdates([inert, future]))).toMatchObject({
        ok: false,
        code: 'INVALID_WORKSPACE_UPDATE',
      });
    } finally {
      gap.destroy();
    }
    expect(Y.encodeStateAsUpdate(workspace.ydoc)).toEqual(unchanged);
    Y.applyUpdate(workspace.ydoc, inert);
    expect(workspace.ydoc.getMap('meta').has('child')).toBe(false);
    const later = diff(client, () =>
      client.getMap('meta').set('after-inert', true),
    );
    expect(guard(workspace, later)).toEqual({ ok: true });
    Y.applyUpdate(workspace.ydoc, later);
    expect(workspace.ydoc.getMap('meta').get('after-inert')).toBe(true);
  } finally {
    await workspace.destroy();
    await seed.destroy();
    server.destroy();
    client.destroy();
  }
});

// Contradictory client clocks are hostile input, not normal collaboration.
// A collected parent alone cannot establish that the incoming clock interval is inert.
it.each(['partly-collected', 'deleted-item'] as const)(
  'rejects unresolved ancestry whose interval contains %s content',
  async (kind) => {
    const seed = await WorkspaceTesting.open({ workspaceId: 'gc-coverage' });
    const server = new Y.Doc();
    const forged = new Y.Doc();
    let workspace:
      | Awaited<ReturnType<typeof WorkspaceTesting.openFromUpdate>>
      | undefined;
    try {
      Y.applyUpdate(server, Y.encodeStateAsUpdate(seed.ydoc));
      server.clientID = 201;
      const parent = new Y.Map();
      const text = new Y.Text();
      parent.set('text', text);
      server.getMap('meta').set('collected', parent);
      if (kind === 'deleted-item') text.insert(0, 'hello');
      Y.applyUpdate(forged, Y.encodeStateAsUpdate(server));
      const baseline = Y.encodeStateVector(forged);
      if (kind === 'partly-collected') {
        text.insert(0, 'abcdef');
        server.getMap('meta').delete('collected');
        server.getMap('meta').set('live', true);
        forged.clientID = 201;
      } else {
        server.clientID = 301;
        server.getMap('meta').set('deleted', new Y.Map());
        server.getMap('meta').delete('deleted');
        server.getMap('meta').delete('collected');
        forged.clientID = 301;
      }
      const forgedText = forged
        .getMap<Y.Map<Y.Text>>('meta')
        .get('collected')!
        .get('text')!;
      forgedText.insert(0, kind === 'partly-collected' ? 'abcdefg' : 'x');
      const update = Y.encodeStateAsUpdate(forged, baseline);
      workspace = await WorkspaceTesting.openFromUpdate(
        { workspaceId: 'gc-coverage' },
        Y.encodeStateAsUpdate(server),
      );
      const before = Y.encodeStateAsUpdate(workspace.ydoc);
      expect(guard(workspace, update)).toMatchObject({
        ok: false,
        code: 'INVALID_WORKSPACE_UPDATE',
      });
      expect(Y.encodeStateAsUpdate(workspace.ydoc)).toEqual(before);
    } finally {
      await workspace?.destroy();
      await seed.destroy();
      server.destroy();
      forged.destroy();
    }
  },
);
