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

it('keeps a value a peer sets on the copy at the same time', async () => {
  const { doc, setValues, values } = await open('yjs');
  await setValues({ icon: false });
  const peer = new Y.Doc();
  Y.applyUpdate(peer, Y.encodeStateAsUpdate(doc.ydoc));
  const seen = Y.encodeStateVector(peer);
  const pageId = doc.getPages()[0]!.id;
  const copy = peer.getMap<Y.Map<Y.Map<Y.Map<unknown>>>>('pages').get(pageId)!;
  (
    copy.get('nodes')!.get('buy')!.get('componentProperties') as Y.Map<unknown>
  ).set('size', 'Large');

  await applyPatch(
    doc,
    [{ op: 'set', id: 'buy', attrs: { props: { label: 'Buy' } }, unset: [] }],
    { label: 'Undo turn', authority: { kind: 'user' } },
  );
  Y.applyUpdate(doc.ydoc, Y.encodeStateAsUpdate(peer, seen));

  expect(values()).toEqual({ label: 'Buy', size: 'Large' });
  peer.destroy();
});
