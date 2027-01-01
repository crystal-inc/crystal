/** A patch states every property value a copy holds: what it leaves out goes. */
import { afterEach, describe, expect, it } from 'vitest';
import * as Y from 'yjs';
import { createTestNode } from '@repo/engine/testing';
import type { WorkspaceDoc } from '@repo/workspace';
import { WorkspaceTesting } from '@repo/workspace/testing';
import { diff } from '../../src/diff/diff';
import { applyPatch } from '../../src/scene/applyPatch';
import { fromWorkspace } from '../../src/scene/fromWorkspace';

const docs: WorkspaceDoc[] = [];
afterEach(async () => {
  for (const doc of docs.splice(0)) await doc.destroy();
});

/** Button has a Label and an Icon property; Buy is a copy that sets Label. */
async function open(backend: 'yjs' | 'compact') {
  const workspaceId = `instance-properties-${docs.length}-${Math.random()}`;
  const doc =
    backend === 'compact'
      ? await WorkspaceTesting.openCompact({ workspaceId })
      : await WorkspaceTesting.open({ workspaceId });
  docs.push(doc);
  const graph = doc.getPages()[0]!.sceneGraph;
  await doc.atomic('Seed', () => {
    graph.addNode({
      ...createTestNode('frame', {
        componentSet: { defaultVariantId: 'only', variantAxes: [] },
        componentPropertyDefs: {
          definitions: [
            { id: 'label', name: 'Label', type: 'text', defaultValue: 'Save' },
            { id: 'icon', name: 'Icon', type: 'boolean', defaultValue: true },
          ],
        },
      }),
      id: 'button',
    });
    graph.addNode(
      {
        ...createTestNode('frame', { componentVariant: { coordinates: {} } }),
        id: 'only',
      },
      'button',
    );
    graph.addNode({
      ...createTestNode('frame', {
        instance: { componentSetId: 'button', variantId: 'only' },
        componentProperties: { values: { label: 'Buy' } },
      }),
      id: 'buy',
    });
  });
  return {
    doc,
    setValues: (values: Record<string, string | boolean>) =>
      doc.atomic('Set', () =>
        graph.updateComponent('buy', 'componentProperties', { values }),
      ),
    values: () => graph.getNode('buy')?.components.componentProperties?.values,
  };
}

describe.each(['yjs', 'compact'] as const)(
  'a patch of the property values of a copy (%s)',
  (backend) => {
    it('takes away a value that is not in the state it goes back to', async () => {
      const { doc, setValues, values } = await open(backend);
      const before = fromWorkspace(doc);
      await setValues({ label: 'Order', icon: false });
      expect(values()).toEqual({ label: 'Order', icon: false });

      const result = await applyPatch(doc, diff(fromWorkspace(doc), before), {
        label: 'Undo turn',
        authority: { kind: 'user' },
      });

      expect(result).toMatchObject({ applied: 1, rejected: [] });
      expect(values()).toEqual({ label: 'Buy' });
      expect(diff(fromWorkspace(doc), before)).toEqual([]);

      await doc.undo.undoAsync();
      expect(values()).toEqual({ label: 'Order', icon: false });
    });

    it('takes away the last value a copy holds', async () => {
      const { doc, values } = await open(backend);

      await applyPatch(
        doc,
        [{ op: 'set', id: 'buy', attrs: { props: {} }, unset: [] }],
        { label: 'Reset', authority: { kind: 'agent' } },
      );

      expect(values() ?? {}).toEqual({});
    });
  },
);

/** What a peer that has not seen the patch yet sends: Size set on the copy. */
function peerSetsSize(doc: WorkspaceDoc): () => void {
  const compact = doc.compactDocument;
  if (compact) {
    const seen = [...compact.pendingBatches];
    seen.forEach(({ opId }, index) => compact.acknowledge(opId, index + 1));
    return () =>
      compact.applyRemote({
        seq: seen.length + 1,
        opId: 'peer',
        actorId: 'peer',
        ops: [
          {
            op: 'set',
            kind: 'node',
            id: 'buy',
            key: 'componentProperties:entry:size',
            value: 'Large',
          },
        ],
      });
  }
  const peer = new Y.Doc();
  Y.applyUpdate(peer, Y.encodeStateAsUpdate(doc.ydoc));
  const seen = Y.encodeStateVector(peer);
  const page = peer
    .getMap<Y.Map<Y.Map<Y.Map<unknown>>>>('pages')
    .get(doc.getPages()[0]!.id)!;
  const values = page.get('nodes')!.get('buy')!.get('componentProperties');
  (values as Y.Map<unknown>).set('size', 'Large');
  const update = Y.encodeStateAsUpdate(peer, seen);
  peer.destroy();
  return () => Y.applyUpdate(doc.ydoc, update);
}

describe.each(['yjs', 'compact'] as const)(
  'a value a peer sets on the copy at the same time (%s)',
  (backend) => {
    it.each([
      [
        'takes one value away',
        { attrs: { props: { label: 'Buy' } }, unset: [] },
        { label: 'Buy', size: 'Large' },
      ],
      [
        'takes all values away',
        { attrs: {}, unset: ['props'] },
        { size: 'Large' },
      ],
    ])('stays when the patch %s', async (_, change, expected) => {
      const { doc, setValues, values } = await open(backend);
      await setValues({ icon: false });
      const receive = peerSetsSize(doc);

      await applyPatch(doc, [{ op: 'set', id: 'buy', ...change }], {
        label: 'Undo turn',
        authority: { kind: 'user' },
      });
      receive();

      expect(values()).toEqual(expected);
    });
  },
);
