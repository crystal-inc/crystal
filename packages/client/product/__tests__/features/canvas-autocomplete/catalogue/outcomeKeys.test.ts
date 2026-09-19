import { afterEach, expect, it } from 'vitest';
import { createNode } from '@repo/engine/nodes';
import { parseTokenId } from '@repo/engine/tokens';
import { uniformValue } from '@repo/shared';
import { WorkspaceTesting } from '@repo/workspace/testing';
import { createCanvasContextIndex } from '@/features/canvas-autocomplete/contextIndex';
import { updateActionHeads } from '@/features/canvas-autocomplete/actionSpaceUpdates';
import { relationActionHeads } from '@/features/canvas-autocomplete/actionSpaceRelations';
import type { ActionSpaceInput } from '@/features/canvas-autocomplete/actionSpaceTypes';

const cleanups: (() => void | Promise<void>)[] = [];
afterEach(async () => {
  for (const stop of cleanups.splice(0).reverse()) await stop();
});
async function setup() {
  const doc = await WorkspaceTesting.open({ workspaceId: crypto.randomUUID() });
  cleanups.push(() => doc.destroy());
  const page = doc.getPages()[0]!;
  const index = createCanvasContextIndex(page);
  cleanups.push(index.dispose);
  const input = (): ActionSpaceInput => ({
    doc,
    page,
    entries: index.entries(),
    selectedIds: ['target'],
    invoked: true,
    history: [],
    protectedProperties: new Set(),
    dismissed: new Set(),
  });
  return { page, input };
}
const card = (radius: number, x = 0) =>
  createNode('rect', {
    transform: { x, y: 0, width: 100, height: 60 },
    cornerRadius: { cornerRadius: uniformValue(radius) },
  });

it('gives equal-valued references one outcome key and counts page-wide support', async () => {
  const { page, input } = await setup();
  page.sceneGraph.addNode({ ...card(0), id: 'target' });
  for (let i = 0; i < 3; i++)
    page.sceneGraph.addNode({ ...card(16, 120 * (i + 1)), id: `peer${i}` });
  page.sceneGraph.addNode({ ...card(8, 600), id: 'odd' });
  const nodes = [...page.sceneGraph.getAllNodes().values()];
  const head = updateActionHeads(input(), 'target', nodes, nodes).find(
    (h) => h.operation === 'cornerRadius',
  )!;
  const fromPeers = head.options.filter((o) => o.evidenceIds[0]?.startsWith('peer'));
  expect(new Set(fromPeers.map((o) => o.outcomeKey)).size).toBe(1);
  expect(fromPeers[0]!.support).toEqual({ siblings: 3, others: 0 });
  const preset16 = head.options.find((o) => o.id === 'p16')!;
  expect(preset16.outcomeKey).toBe(fromPeers[0]!.outcomeKey);
  expect(preset16.evidenceIds).toEqual([]);
  expect(head.options.find((o) => o.evidenceIds[0] === 'odd')!.outcomeKey).not.toBe(
    fromPeers[0]!.outcomeKey,
  );
});

it('gives a token-bound radius and an equal literal radius different outcome keys', async () => {
  const doc = await WorkspaceTesting.open({ workspaceId: crypto.randomUUID() });
  cleanups.push(() => doc.destroy());
  const page = doc.getPages()[0]!;
  const index = createCanvasContextIndex(page);
  cleanups.push(index.dispose);
  const tokenId = parseTokenId('card-radius');
  doc.tokenStore.addSet({ id: 'tokens', name: 'Tokens', tokens: {} });
  doc.tokenStore.setToken('tokens', tokenId, {
    id: tokenId,
    setId: 'tokens',
    path: 'radius.card',
    name: 'Card',
    type: 'borderRadius',
    value: { type: 'borderRadius', source: '16px' },
  });
  doc.tokenStore.setTokenSetStatus('tokens', 'enabled');
  page.sceneGraph.addNode({ ...card(0), id: 'target' });
  page.sceneGraph.addNode({
    ...createNode('frame', {
      transform: { x: 120, y: 0, width: 100, height: 60 },
      cornerRadius: { cornerRadius: uniformValue(16) },
      valueSources: {
        sources: { 'cornerRadius:all': { source: '{radius.card}' } },
      },
    }),
    id: 'bound',
    name: 'Bound',
  });
  page.sceneGraph.addNode({ ...card(16, 240), id: 'literal' });
  const input: ActionSpaceInput = {
    doc, page, entries: index.entries(), selectedIds: ['target'],
    invoked: true, history: [], protectedProperties: new Set(), dismissed: new Set(),
  };
  const nodes = [...page.sceneGraph.getAllNodes().values()];
  const head = updateActionHeads(input, 'target', nodes, nodes).find(
    (h) => h.operation === 'cornerRadius',
  )!;
  const bound = head.options.find((o) => o.evidenceIds[0] === 'bound')!;
  const literal = head.options.find((o) => o.evidenceIds[0] === 'literal')!;
  expect(bound.outcomeKey).not.toBe(literal.outcomeKey);
});

it('no longer offers bare x / y value heads', async () => {
  const { page, input } = await setup();
  page.sceneGraph.addNode({ ...card(0), id: 'target' });
  page.sceneGraph.addNode({ ...card(0, 300), id: 'peer' });
  const nodes = [...page.sceneGraph.getAllNodes().values()];
  const operations = updateActionHeads(input(), 'target', nodes, nodes).map(
    (h) => h.operation,
  );
  expect(operations).not.toContain('x');
  expect(operations).not.toContain('y');
});

it('keys relations by the resulting position', async () => {
  const { page, input } = await setup();
  page.sceneGraph.addNode({ ...card(0, 40), id: 'target' });
  page.sceneGraph.addNode({ ...card(0, 0), id: 'a' });
  page.sceneGraph.addNode({
    ...createNode('rect', { transform: { x: 0, y: 200, width: 100, height: 60 } }),
    id: 'b',
  });
  const nodes = [...page.sceneGraph.getAllNodes().values()];
  const head = relationActionHeads(input(), 'target', nodes).find(
    (h) => h.operation === 'relate:x',
  )!;
  const toZero = head.options.filter((o) => o.outcomeKey === 'x:0');
  expect(toZero.length).toBeGreaterThan(1);
  expect(new Set(toZero.flatMap((o) => o.evidenceIds))).toEqual(new Set(['a', 'b']));
});
