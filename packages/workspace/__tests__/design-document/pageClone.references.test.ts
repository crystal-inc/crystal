import { describe, expect, it } from 'vitest';
import {
  DEFAULT_PROTOTYPE_TRANSITION,
  createBehaviorEntry,
  type PrototypeInteraction,
} from '@repo/engine/nodes';
import { createTestNode } from '@repo/engine/testing';
import type { WorkspaceDoc } from '../../src';
import { WorkspaceTesting } from '../../src/testing';

const navigate = (id: string, frameId: string): PrototypeInteraction => ({
  id,
  trigger: { kind: 'click' },
  action: {
    kind: 'navigate',
    frameId,
    transition: DEFAULT_PROTOTYPE_TRANSITION,
  },
});

/**
 * A page copy follows the node references stored INSIDE values the same way
 * a forest copy does: a prototype target, a behavior's declared `nodeRefs`
 * and an instance's own prototype (a root override) point at the copies of
 * nodes on the page, and at the original of anything outside it.
 */
async function check(doc: WorkspaceDoc) {
  const page = doc.getPages()[0]!;
  const graph = page.sceneGraph;
  graph.addNode({ ...createTestNode('frame'), id: 'home', name: 'Home' });
  graph.addNode({ ...createTestNode('frame'), id: 'detail', name: 'Detail' });
  graph.addNode(
    { ...createTestNode('rect'), id: 'button', name: 'Button' },
    'home',
  );
  graph.updateComponent('button', 'prototype', {
    interactions: [navigate('i1', 'detail'), navigate('i2', 'elsewhere')],
  });
  graph.updateComponent('home', 'behavior', {
    entries: [
      createBehaviorEntry({
        kind: 'load',
        title: 'Refs',
        js: 'void crystal.refs;',
        nodeRefs: { target: 'button', outside: 'elsewhere' },
      }),
    ],
  });
  graph.addNode({
    ...createTestNode('frame', {
      componentSet: { defaultVariantId: 'variant', variantAxes: [] },
    }),
    id: 'set',
  });
  graph.addNode(
    {
      ...createTestNode('frame', { componentVariant: { coordinates: {} } }),
      id: 'variant',
    },
    'set',
  );
  graph.addNode(
    {
      ...createTestNode('frame', {
        instance: { componentSetId: 'set', variantId: 'variant' },
        instanceOverrides: {
          properties: [
            {
              layerPath: [],
              property: {
                kind: 'component-field',
                component: 'prototype',
                path: ['interactions'],
              },
              value: { kind: 'value', value: [navigate('i3', 'detail')] },
            },
          ],
        },
      }),
      id: 'chip',
    },
    'home',
  );

  const copy = doc.getPage(doc.duplicatePage(page.id))!.sceneGraph;
  const byName = (name: string) =>
    [...copy.getAllNodes().values()].find((node) => node.name === name)!;
  const copiedDetail = byName('Detail').id;
  expect(copiedDetail).not.toBe('detail');

  const button = byName('Button');
  expect(
    button.components.prototype!.interactions.map((i) =>
      i.action.kind === 'navigate' ? i.action.frameId : null,
    ),
  ).toEqual([copiedDetail, 'elsewhere']);

  expect(byName('Home').components.behavior!.entries[0]!.nodeRefs).toEqual({
    target: button.id,
    outside: 'elsewhere',
  });

  const chip = [...copy.getAllNodes().values()].find(
    (node) => node.components.instance !== undefined,
  )!;
  const override = chip.components.instanceOverrides!.properties[0]!;
  expect(override.value).toMatchObject({
    kind: 'value',
    value: [{ action: { frameId: copiedDetail } }],
  });

  // The source page is untouched.
  expect(
    graph.getNode('button')!.components.prototype!.interactions[0]!.action,
  ).toMatchObject({ frameId: 'detail' });
  await doc.destroy();
}

describe('duplicatePage — references inside values', () => {
  it('Yjs', async () => {
    await check(await WorkspaceTesting.open({ workspaceId: 'w-refs' }));
  });

  it('compact', async () => {
    await check(await WorkspaceTesting.openCompact({ workspaceId: 'c-refs' }));
  });
});
