import type { BuiltinEffect } from '@repo/paint';
import { expect, it } from 'vitest';
import * as Y from 'yjs';
import { createTestNode } from '@repo/engine/testing';
import { parseTokenId, type MaterializedToken } from '@repo/engine/tokens';
import { WorkspaceTesting } from '../../src/testing';
import { WorkspaceActionRunner } from '../../src/mutations';
import { setPropertySource } from '../../src/operations/values/setPropertySource';
import { planValueSourcePreviews } from '../../src/operations/values/planValueSourcePreviews';

it('keeps live Effect parameters updating while its token path is being renamed', async () => {
  const doc = await WorkspaceTesting.open({ workspaceId: crypto.randomUUID() });
  try {
    const page = doc.getPages()[0]!;
    const rect = createTestNode('rect');
    rect.id = 'rect';
    page.sceneGraph.addNode(rect);
    doc.tokenStore.addSet({ id: 'tokens', name: 'Tokens', tokens: {} });
    const token: MaterializedToken = {
      id: parseTokenId('effect-rename'),
      setId: 'tokens',
      name: 'effects.card',
      path: 'effects.card',
      type: 'effect',
      value: { type: 'effect', parts: { type: 'blur', radius: '8' } },
    };
    doc.tokenStore.setToken('tokens', token.id, token);
    doc.tokenStore.setTokenSetStatus('tokens', 'enabled');
    const bound = await new WorkspaceActionRunner(doc).run(
      'Bind Effect',
      (mutation) =>
        setPropertySource(doc, mutation, {
          pageId: page.id,
          sceneTarget: { kind: 'node', nodeId: rect.id },
          bindingTarget: { kind: 'composite', property: 'effect.all' },
          authoredSource: '{effects.card}',
        }),
    );
    expect(bound.ok && bound.value.ok).toBe(true);
    expect(
      (
        page.sceneGraph.getNode(rect.id)?.components.effects
          ?.effects?.[0] as BuiltinEffect
      )?.radius,
    ).toBe(8);
    const before = Y.encodeStateAsUpdate(doc.ydoc);
    const history = doc.undo.undoStackLength;
    const owner = Symbol('rename-preview');
    doc.tokenStore
      .getPreviewStore()
      .forOwner(owner)
      .set({
        ...token,
        name: 'effects.renamed',
        path: 'effects.renamed',
        value: { type: 'effect', parts: { type: 'blur', radius: '20' } },
      });
    const plan = planValueSourcePreviews(doc, ['effects.card'], {
      previewSelection: { kind: 'owner', owner },
      referenceRemap: { oldPath: 'effects.card', newPath: 'effects.renamed' },
    });
    const effects =
      plan?.get(page.id)?.get(rect.id)?.effects ??
      page.sceneGraph.getNode(rect.id)!.components.effects;
    expect((effects?.effects?.[0] as BuiltinEffect | undefined)?.radius).toBe(
      20,
    );
    expect(
      (
        page.sceneGraph.getNode(rect.id)?.components.effects
          ?.effects?.[0] as BuiltinEffect
      )?.radius,
    ).toBe(8);
    expect(Y.encodeStateAsUpdate(doc.ydoc)).toEqual(before);
    expect(doc.undo.undoStackLength).toBe(history);
  } finally {
    await doc.destroy();
  }
});

it('updates renamed shadow parameters while preserving a real scalar override and sibling effect', async () => {
  const doc = await WorkspaceTesting.open({ workspaceId: crypto.randomUUID() });
  try {
    const page = doc.getPages()[0]!;
    const rect = createTestNode('rect', {
      effects: {
        effects: [
          { referenceId: 'sibling', type: 'blur', radius: 3, visible: true },
        ],
      },
    });
    rect.id = 'rect';
    page.sceneGraph.addNode(rect);
    doc.tokenStore.addSet({ id: 'tokens', name: 'Tokens', tokens: {} });
    const token: MaterializedToken = {
      id: parseTokenId('shadow-rename'),
      setId: 'tokens',
      name: 'effects.card',
      path: 'effects.card',
      type: 'effect',
      value: {
        type: 'effect',
        parts: {
          type: 'dropShadow',
          color: '#ff0000ff',
          x: '1',
          y: '2',
          radius: '8',
          spread: '0',
        },
      },
    };
    doc.tokenStore.setToken('tokens', token.id, token);
    doc.tokenStore.setToken('tokens', parseTokenId('custom-radius'), {
      name: 'radius.custom',
      path: 'radius.custom',
      type: 'number',
      value: { type: 'number', source: '44' },
    });
    doc.tokenStore.setTokenSetStatus('tokens', 'enabled');
    const runner = new WorkspaceActionRunner(doc);
    const bound = await runner.run('Bind shadow', (mutation) =>
      setPropertySource(doc, mutation, {
        pageId: page.id,
        sceneTarget: { kind: 'node', nodeId: rect.id },
        bindingTarget: { kind: 'composite', property: 'effect.all' },
        authoredSource: '{effects.card}',
      }),
    );
    expect(bound.ok && bound.value.ok).toBe(true);
    const effectKey = page.sceneGraph.getNode(rect.id)!.components.effects!
      .effects[1]!.referenceId!;
    const overridden = await runner.run('Override shadow radius', (mutation) =>
      setPropertySource(doc, mutation, {
        pageId: page.id,
        sceneTarget: { kind: 'node', nodeId: rect.id },
        bindingTarget: { kind: 'effect', effectKey, field: 'radius' },
        authoredSource: '{radius.custom}',
      }),
    );
    expect(overridden).toMatchObject({ ok: true, value: { ok: true } });
    const before = Y.encodeStateAsUpdate(doc.ydoc);
    const history = doc.undo.undoStackLength;
    const owner = Symbol('shadow-rename-preview');
    doc.tokenStore
      .getPreviewStore()
      .forOwner(owner)
      .set({
        ...token,
        name: 'effects.renamed',
        path: 'effects.renamed',
        value: {
          type: 'effect',
          parts: {
            type: 'dropShadow',
            color: '#0000ffff',
            x: '7',
            y: '9',
            radius: '20',
            spread: '4',
          },
        },
      });
    const patch = planValueSourcePreviews(doc, ['effects.card'], {
      previewSelection: { kind: 'owner', owner },
      referenceRemap: { oldPath: 'effects.card', newPath: 'effects.renamed' },
    })
      ?.get(page.id)
      ?.get(rect.id);
    expect(patch?.effects?.effects).toEqual([
      { referenceId: 'sibling', type: 'blur', radius: 3, visible: true },
      {
        referenceId: effectKey,
        type: 'dropShadow',
        radius: 44,
        color: { r: 0, g: 0, b: 1, a: 1 },
        offset: { x: 7, y: 9 },
        spread: 4,
        visible: true,
      },
    ]);
    expect(
      patch?.valueSources?.sources?.[`effect:${effectKey}:radius`],
    ).toEqual({
      source: '{radius.custom}',
    });
    expect(
      patch?.valueSources?.sources?.[`effect:${effectKey}:color`],
    ).toMatchObject({ source: '{effects.renamed}', subField: 'color' });
    expect(Y.encodeStateAsUpdate(doc.ydoc)).toEqual(before);
    expect(doc.undo.undoStackLength).toBe(history);
  } finally {
    await doc.destroy();
  }
});
