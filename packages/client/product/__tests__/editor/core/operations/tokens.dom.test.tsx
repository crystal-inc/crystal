import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { renderWithDoc } from '../../../_test-utils';
import {
  useSceneStore,
  attachSceneGraph,
} from '@/features/editor/core/stores/scene';
import { setCurrentDoc } from '@/features/editor/core/engine/currentDoc';
import { insertNode } from '@/features/editor/core/operations/insertNode';
import { applyToken } from '@/features/editor/core/operations/values/applyToken';
import { clearTokenBinding } from '@/features/editor/core/operations/values/clearTokenBinding';
import { createTokenSet } from '@/features/editor/core/operations/values/authoring';
import { hasComponent } from '@repo/engine/nodes';
import { setTestToken } from '../../../_tokenTestUtils';

const cleanups: Array<() => void> = [];

beforeEach(() => {
  useSceneStore.setState({ graph: null } as never);
});

afterEach(() => {
  for (const fn of cleanups.splice(0)) fn();
  useSceneStore.setState({ graph: null } as never);
});

describe('tokens canonical ops', () => {
  it('preserves the exact store failure as structured operation error cause', async () => {
    const { doc } = await renderWithDoc(<div />);
    setCurrentDoc(doc);
    cleanups.push(() => setCurrentDoc(null));
    doc.tokenStore.addSet({ id: 'existing', name: 'Tokens', tokens: {} });

    const result = await createTokenSet({
      set: { id: 'new', name: 'Tokens', tokens: {} },
    });

    expect(result).toEqual({
      ok: false,
      error: {
        code: 'create-set-failed',
        message: 'TokenSetNameConflict: existing',
        cause: {
          ok: false,
          reason: 'TokenSetNameConflict',
          conflictingIds: ['existing'],
        },
      },
    });
  });

  it('applyToken returns ok when binding a color token to a rect node', async () => {
    const { doc } = await renderWithDoc(<div />);
    const page = doc.getPages()[0]!;
    const detach = attachSceneGraph(page.sceneGraph);
    setCurrentDoc(doc);
    cleanups.push(() => {
      detach();
      setCurrentDoc(null);
    });

    const setId = 'set-1';
    await doc.atomic('seed', () => {
      doc.tokenStore.addSet({
        id: setId,
        name: 'operation-tokens',
        tokens: {},
      });
      setTestToken(doc.tokenStore, setId, 'colors.primary', {
        name: 'colors.primary',
        type: 'color',
        value: { type: 'color', source: '#ff0000ff' },
      } as never);
    });

    const f = await insertNode({
      parentId: null,
      node: {
        type: 'rect',
        components: {
          transform: { x: 0, y: 0, width: 50, height: 50, rotation: 0 },
        },
      } as never,
    });
    expect(f.ok).toBe(true);

    const r = await applyToken({
      nodeId: f.data!.nodeId,
      tokenPath: 'colors.primary',
      tokenSetId: setId,
    });
    expect(r.ok).toBe(true);
  });

  it('applyToken returns an error when token is not found', async () => {
    const { doc } = await renderWithDoc(<div />);
    const page = doc.getPages()[0]!;
    const detach = attachSceneGraph(page.sceneGraph);
    setCurrentDoc(doc);
    cleanups.push(() => {
      detach();
      setCurrentDoc(null);
    });

    const f = await insertNode({
      parentId: null,
      node: {
        type: 'rect',
        components: {
          transform: { x: 0, y: 0, width: 50, height: 50, rotation: 0 },
        },
      } as never,
    });
    expect(f.ok).toBe(true);

    const r = await applyToken({
      nodeId: f.data!.nodeId,
      tokenPath: 'nonexistent.token',
      tokenSetId: 'nonexistent-set',
    });
    expect(r.ok).toBe(false);
    expect(r.error?.code).toBe('apply-token-failed');
  });

  it('applyToken routes an Effect Token through the composite Workspace target', async () => {
    const { doc } = await renderWithDoc(<div />);
    const page = doc.getPages()[0]!;
    const detach = attachSceneGraph(page.sceneGraph);
    setCurrentDoc(doc);
    cleanups.push(() => {
      detach();
      setCurrentDoc(null);
    });
    const setId = 'shadow-set';
    await doc.atomic('seed', () => {
      doc.tokenStore.addSet({ id: setId, name: 'shadows', tokens: {} });
      setTestToken(doc.tokenStore, setId, 'shadow.card', {
        name: 'shadow.card',
        type: 'effect',
        value: {
          type: 'effect',
          parts: {
            type: 'innerShadow',
            color: '#ff000080',
            x: '1',
            y: '2',
            radius: '3',
            spread: '-1',
          },
        },
      } as never);
    });
    const inserted = await insertNode({
      parentId: null,
      node: {
        type: 'rect',
        components: {
          transform: { x: 0, y: 0, width: 50, height: 50, rotation: 0 },
          effects: {
            effects: [
              {
                // Default Apply addresses the first effect of the token's kind
                // (da6f1a063); this dropShadow is another kind, so it gains a sibling.
                referenceId: 'shadow-a',
                type: 'dropShadow',
                color: { r: 0, g: 0, b: 0, a: 0.2 },
                offset: { x: 0, y: 2 },
                radius: 4,
                spread: 0,
                visible: true,
              },
            ],
          },
        },
      } as never,
    });
    expect(inserted.ok).toBe(true);
    const originalShadow = structuredClone(
      page.sceneGraph.getNode(inserted.data!.nodeId)!.components.effects!
        .effects[0]!,
    );

    const result = await applyToken({
      nodeId: inserted.data!.nodeId,
      tokenPath: 'shadow.card',
      tokenSetId: setId,
    });
    expect(result.ok).toBe(true);
    const node = page.sceneGraph.getNode(inserted.data!.nodeId)!;
    const effects = node.components.effects!.effects;
    expect(effects).toHaveLength(2);
    expect(effects[0]).toEqual(originalShadow);
    expect(effects[1]).toMatchObject({
      referenceId: expect.any(String),
      type: 'innerShadow',
      radius: 3,
      spread: -1,
      offset: { x: 1, y: 2 },
    });
    const effectId = effects[1]!.referenceId;
    expect(effectId).not.toBe(originalShadow.referenceId);
    const sources = node.components.valueSources!.sources;
    expect(Object.keys(sources)).toHaveLength(6);
    expect(sources[`effect:${effectId}:radius`]).toEqual({
      source: '{shadow.card}',
      subField: 'radius',
    });
  });

  it('clearTokenBinding returns ok for a node (even with no binding at that target)', async () => {
    const { doc } = await renderWithDoc(<div />);
    const page = doc.getPages()[0]!;
    const detach = attachSceneGraph(page.sceneGraph);
    setCurrentDoc(doc);
    cleanups.push(() => {
      detach();
      setCurrentDoc(null);
    });

    const f = await insertNode({
      parentId: null,
      node: {
        type: 'rect',
        components: {
          transform: { x: 0, y: 0, width: 50, height: 50, rotation: 0 },
        },
      } as never,
    });
    expect(f.ok).toBe(true);

    const r = await clearTokenBinding({
      nodeId: f.data!.nodeId,
      target: { kind: 'transform', field: 'width' },
    });
    expect(r.ok).toBe(true);
  });

  it('applies multi-target sizing atomically when one target is already current', async () => {
    const { doc } = await renderWithDoc(<div />);
    const page = doc.getPages()[0]!;
    const graph = page.sceneGraph;
    const detach = attachSceneGraph(graph);
    setCurrentDoc(doc);
    cleanups.push(() => {
      detach();
      setCurrentDoc(null);
    });
    const setId = 'mixed-sizing';
    await doc.atomic('seed', () => {
      doc.tokenStore.addSet({ id: setId, name: 'Mixed sizing', tokens: {} });
      setTestToken(doc.tokenStore, setId, 'size.card', {
        name: 'size.card',
        type: 'sizing',
        value: { type: 'sizing', source: '48' },
      } as never);
    });
    const inserted = await insertNode({
      parentId: null,
      node: {
        type: 'rect',
        components: {
          transform: { x: 0, y: 0, width: 20, height: 20, rotation: 0 },
        },
      } as never,
    });
    expect(inserted.ok).toBe(true);
    const nodeId = inserted.data!.nodeId;
    await doc.atomic('seed current height binding', () => {
      graph.updateComponent(nodeId, 'transform', { height: 48 });
      graph.updateComponent(nodeId, 'valueSources', {
        sources: {
          'transform:height': { source: '{size.card}' },
        },
      });
    });

    const result = await applyToken({
      nodeId,
      tokenPath: 'size.card',
      tokenSetId: setId,
    });

    expect(result).toEqual({ ok: true });
    const node = graph.getNode(nodeId)!;
    expect(node.components.transform).toMatchObject({ width: 48, height: 48 });
    expect(node.components.valueSources?.sources).toMatchObject({
      'transform:width': { source: '{size.card}' },
      'transform:height': { source: '{size.card}' },
    });
  });

  it('clearTokenBinding clears a previously applied binding', async () => {
    const { doc } = await renderWithDoc(<div />);
    const page = doc.getPages()[0]!;
    const detach = attachSceneGraph(page.sceneGraph);
    setCurrentDoc(doc);
    cleanups.push(() => {
      detach();
      setCurrentDoc(null);
    });

    const setId = 'set-2';
    await doc.atomic('seed', () => {
      doc.tokenStore.addSet({ id: setId, name: 'tokens', tokens: {} });
      setTestToken(doc.tokenStore, setId, 'spacing.md', {
        name: 'spacing.md',
        type: 'sizing',
        value: { type: 'sizing', source: '48' },
      } as never);
    });

    const f = await insertNode({
      parentId: null,
      node: {
        type: 'rect',
        components: {
          transform: { x: 0, y: 0, width: 50, height: 50, rotation: 0 },
        },
      } as never,
    });
    expect(f.ok).toBe(true);

    const nodeId = f.data!.nodeId;

    // Apply a sizing token — fans out to width AND height
    const applyR = await applyToken({
      nodeId,
      tokenPath: 'spacing.md',
      tokenSetId: setId,
    });
    expect(applyR.ok).toBe(true);

    // Verify the width binding was written
    const nodeAfterApply = page.sceneGraph.getNode(nodeId)!;
    expect(hasComponent(nodeAfterApply, 'valueSources')).toBe(true);

    // Clear the width binding via the canonical op
    const clearR = await clearTokenBinding({
      nodeId,
      target: { kind: 'transform', field: 'width' },
    });
    expect(clearR.ok).toBe(true);
  });

  it('clearTokenBinding returns an error for unmappable collection-keyed targets', async () => {
    const { doc } = await renderWithDoc(<div />);
    const page = doc.getPages()[0]!;
    const detach = attachSceneGraph(page.sceneGraph);
    setCurrentDoc(doc);
    cleanups.push(() => {
      detach();
      setCurrentDoc(null);
    });

    const f = await insertNode({
      parentId: null,
      node: {
        type: 'rect',
        components: {
          transform: { x: 0, y: 0, width: 50, height: 50, rotation: 0 },
        },
      } as never,
    });
    expect(f.ok).toBe(true);

    // 'fill' kind without itemKey cannot be mapped — returns an error
    const r = await clearTokenBinding({
      nodeId: f.data!.nodeId,
      target: { kind: 'fill' },
    });
    expect(r.ok).toBe(false);
    expect(r.error?.code).toBe('clear-binding-failed');
  });
});
