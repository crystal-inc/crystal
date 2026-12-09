import { expect, it } from 'vitest';
import * as Y from 'yjs';
import { createInstanceNode, createNode } from '@repo/engine/nodes';
import { WorkspaceDoc } from '../../src/design-document/WorkspaceDoc';
import { areValueSourcesMaterialized } from '../../src/operations/values/areValueSourcesMaterialized';
import { WorkspaceTesting } from '../../src/testing';

it('declines an instance proof while a remote binding is visible before its index update', async () => {
  const doc = await WorkspaceTesting.open({
    workspaceId: 'instance-proof',
    backend: 'yjs',
  });
  const page = doc.getPages()[0]!;
  const graph = page.sceneGraph;
  const variant = createNode('frame');
  const master = createNode('frame', {
    componentSet: { defaultVariantId: variant.id, variantAxes: [] },
  });
  const instance = createInstanceNode({
    componentSetId: master.id,
    variantId: variant.id,
    transform: variant.components.transform,
  });
  await doc.atomic('Seed component', () => {
    graph.addNode(master);
    graph.addNode(variant, master.id);
    graph.addNode(instance);
  });
  const remote = await WorkspaceDoc.createEphemeralFromSnapshot(
    doc.captureSnapshot(),
  );
  const certify = () =>
    areValueSourcesMaterialized(doc, [
      { pageId: page.id, node: graph.getNode(instance.id)! },
    ]);
  try {
    expect(certify()).toBe(true);
    const sources = { 'transform:width': { source: '300px' } };
    remote
      .getPage(page.id)!
      .sceneGraph.updateComponent(instance.id, 'valueSources', { sources });
    const update = Y.encodeStateAsUpdate(
      remote.ydoc,
      Y.encodeStateVector(doc.ydoc),
    );
    doc.ydoc.transact(() => {
      Y.applyUpdate(doc.ydoc, update);
      expect(
        graph.getNode(instance.id)?.components.valueSources?.sources,
      ).toEqual(sources);
      expect(
        doc.valueSourceIndex.getConsumersForNode(page.id, instance.id),
      ).toHaveLength(0);
      expect(certify()).toBe(false);
    });
    expect(
      doc.valueSourceIndex.getConsumersForNode(page.id, instance.id),
    ).toHaveLength(1);
    expect(certify()).toBe(false);
  } finally {
    await remote.destroy();
    await doc.destroy();
  }
});

it('uses a Compact binding proof only after the change has reached observers', async () => {
  const doc = await WorkspaceTesting.openCompact({
    workspaceId: 'compact-proof',
  });
  const page = doc.getPages()[0]!;
  const node = createNode('rect', {
    valueSources: { sources: { 'transform:width': { source: '100px' } } },
  });
  const certify = () =>
    areValueSourcesMaterialized(doc, [
      { pageId: page.id, node: page.sceneGraph.getNode(node.id)! },
    ]);
  const compact = doc.compactDocument!;
  try {
    await doc.atomic('Seed binding', () => page.sceneGraph.addNode(node));
    expect(certify()).toBe(true);
    const observed: boolean[] = [];
    const unsubscribe = compact.subscribe(() => observed.push(certify()));
    try {
      compact.transact(doc, () => {
        page.sceneGraph.updateComponent(node.id, 'transform', { x: 8 });
        expect(certify()).toBe(false);
      });
    } finally {
      unsubscribe();
    }
    expect(observed).toEqual([false]);
    expect(certify()).toBe(true);
  } finally {
    await doc.destroy();
  }
});
