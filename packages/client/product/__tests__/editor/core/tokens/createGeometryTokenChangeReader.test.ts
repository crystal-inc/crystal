import { afterEach, describe, expect, it, vi } from 'vitest';
import { encodeSnapshot } from '@repo/document-ops';
import { createNode } from '@repo/engine/nodes';
import { componentLayerId } from '@repo/engine/scene';
import { parseTokenId } from '@repo/engine/tokens';
import type { WorkspaceDoc } from '@repo/workspace';
import { WorkspaceTesting } from '@repo/workspace/testing';
import { createGeometryTokenChangeReader } from '@/features/editor/core/tokens/createGeometryTokenChangeReader';

const cleanup: Array<() => void | Promise<void>> = [];
afterEach(async () => {
  for (const release of cleanup.splice(0).reverse()) await release();
});

function putToken(doc: WorkspaceDoc, path: string, source = '18') {
  const id = parseTokenId(path);
  expect(doc.tokenStore.setToken('set', id, {
    id, setId: 'set', name: path, path, type: 'number', value: { type: 'number', source },
  })).toEqual({ ok: true });
}

function boundText(path: string) {
  return createNode('text', { valueSources: { sources: { 'text:fontSize': { source: '{' + path + '}' } } } });
}

async function setup(backend: 'yjs' | 'compact' = 'yjs') {
  const doc = await WorkspaceTesting.open({ backend, workspaceId: 'staged-token-geometry' });
  cleanup.push(() => doc.destroy());
  const page = doc.getPages()[0]!;
  const graph = page.sceneGraph;
  doc.tokenStore.addSet({ id: 'set', name: 'Set', tokens: {} });
  const reader = createGeometryTokenChangeReader(doc, page);
  cleanup.push(() => reader.dispose());
  return { doc, graph, reader, page };
}

describe('Token changes during a staged landing', () => {
  it.each(['yjs', 'compact'] as const)('uses the %s published index for partial and complete arrivals', async (backend) => {
    const { doc, graph, reader } = await setup(backend);
    const root = createNode('frame');
    graph.addNode(root);
    const staged = new Set([root.id]);
    putToken(doc, 'partial');
    expect(reader.consume(staged)).toBe(true);

    const child = boundText('complete');
    graph.addNode(child, root.id);
    staged.add(child.id);
    putToken(doc, 'complete');
    const scan = vi.spyOn(graph, 'getAllNodes');
    expect(reader.consume(staged)).toBe(true);
    expect(scan).not.toHaveBeenCalled();
    scan.mockRestore();

    putToken(doc, 'complete', '24');
    expect(reader.consume(staged)).toBe(false);
  });

  it('finds an existing text bound via a previously unresolved alias', async () => {
    const { doc, graph, reader } = await setup();
    putToken(doc, 'alias', '{late}');
    expect(reader.consume()).toBe(false);
    graph.addNode(boundText('alias'));
    const landing = createNode('rect');
    graph.addNode(landing);
    const staged = new Set([landing.id]);
    putToken(doc, 'late');
    expect(reader.consume(staged)).toBe(false);
  });

  it('keeps instance-layer overrides and component sources conservative', async () => {
    const { doc, graph, reader } = await setup();
    const source = boundText('shared');
    const variant = createNode('frame', { componentVariant: { coordinates: {} } });
    graph.addNode(variant);
    graph.addNode(source, variant.id);
    const instance = createNode('frame', {
      instanceOverrides: { properties: [{
        layerPath: [componentLayerId('label')],
        property: { kind: 'component-field', component: 'transform', path: ['width'] },
        value: { kind: 'value', value: 18, valueSource: { source: '{override}' } },
      }] },
    });
    graph.addNode(instance);
    const staged = new Set([source.id, instance.id]);
    putToken(doc, 'shared');
    expect(reader.consume(staged)).toBe(false);
    putToken(doc, 'override');
    expect(reader.consume(staged)).toBe(false);
  });

  it('keeps mixed revisions, changed modes, open transactions and absent evidence conservative', async () => {
    const { doc, graph, reader } = await setup();
    const landing = createNode('rect');
    graph.addNode(landing);
    const staged = new Set([landing.id]);
    putToken(doc, 'a');
    putToken(doc, 'b');
    expect(reader.consume(staged)).toBe(false);
    doc.tokenThemeStore.createGroup({ id: 'mode', name: 'Mode' });
    expect(reader.consume(staged)).toBe(false);
    putToken(doc, 'c');
    doc.ydoc.transact(() => {
      graph.addNode(boundText('c'));
      expect(reader.consume(staged)).toBe(false);
    });
    expect(reader.consume(staged)).toBe(false);
    reader.dispose();
    putToken(doc, 'd');
    expect(reader.consume(staged)).toBe(false);
  });

  it('leaves a cold page unloaded until its binding index can participate', async () => {
    const { doc: seed, page } = await setup('compact');
    const coldId = seed.addPage('Cold');
    await seed.atomic('Seed cold text', () => seed.getPage(coldId)!.sceneGraph.addNode(boundText('size')));
    const snapshot = encodeSnapshot(seed.compactDocument!.committed, { clocks: true });
    const doc = await WorkspaceTesting.openCompact({
      workspaceId: seed.id,
      compact: { snapshot, eagerPages: false, firstPageId: page.id },
    });
    cleanup.push(() => doc.destroy());
    const active = doc.getPage(page.id)!;
    const cold = doc.getPage(coldId)!;
    const reader = createGeometryTokenChangeReader(doc, active);
    cleanup.push(() => reader.dispose());
    const root = createNode('rect');
    active.sceneGraph.addNode(root);
    expect(cold.isSceneGraphLoaded).toBe(false);
    putToken(doc, 'size');
    expect(reader.consume(new Set([root.id]))).toBe(false);
    expect(cold.isSceneGraphLoaded).toBe(false);
  });

  it('rejects a consumer with the same id on another page', async () => {
    const { doc, graph, reader } = await setup();
    const second = doc.getPage(doc.addPage('Other'))!.sceneGraph;
    const rect = createNode('rect');
    graph.addNode(rect);
    second.addNode({ ...boundText('size'), id: rect.id });
    putToken(doc, 'size');
    expect(reader.consume(new Set([rect.id]))).toBe(false);
  });
});
