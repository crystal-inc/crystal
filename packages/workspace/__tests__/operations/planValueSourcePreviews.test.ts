import { describe, expect, it } from 'vitest';
import * as Y from 'yjs';
import { createTestNode } from '@repo/engine/testing';
import {
  componentLayerId,
  getInstancePropertyOverride,
} from '@repo/engine/scene';
import { parseTokenId, type MaterializedToken } from '@repo/engine/tokens';
import { WorkspaceTesting } from '../../src/testing';
import { WorkspaceActionRunner } from '../../src/mutations';
import { setPropertySource } from '../../src/operations/values/setPropertySource';
import { planValueSourcePreviews } from '../../src/operations/values/planValueSourcePreviews';
import { propagateValueSources } from '../../src/operations/values/propagateValueSources';

const OPACITY = {
  kind: 'component-field',
  component: 'appearance',
  path: ['opacity'],
} as const;

describe('pure value-source preview plans', () => {
  it('prepares an instance descendant in its component layer mode without changing its sibling or definition', async () => {
    const doc = await WorkspaceTesting.open({
      workspaceId: crypto.randomUUID(),
    });
    try {
      const page = doc.getPages()[0]!;
      const graph = page.sceneGraph;
      const layerId = componentLayerId('layer');
      const set = createTestNode('frame', {
        componentSet: { defaultVariantId: 'variant', variantAxes: [] },
      });
      set.id = 'set';
      const variant = createTestNode('frame', {
        componentVariant: { coordinates: {} },
      });
      variant.id = 'variant';
      const child = createTestNode('rect', {
        componentLayer: { id: layerId },
        themeOverrides: { overrides: { scheme: 'dark' } },
      });
      child.id = 'definition';
      const instance = createTestNode('frame', {
        instance: { componentSetId: 'set', variantId: 'variant' },
        instanceOverrides: { properties: [] },
      });
      instance.id = 'instance';
      const sibling = createTestNode('frame', {
        instance: { componentSetId: 'set', variantId: 'variant' },
        instanceOverrides: { properties: [] },
      });
      sibling.id = 'sibling';
      await doc.atomic('Seed instances', () => {
        graph.addNode(set);
        graph.addNode(variant, set.id);
        graph.addNode(child, variant.id);
        graph.addNode(instance);
        graph.addNode(sibling);
      });
      doc.tokenStore.addSet({ id: 'light', name: 'Light', tokens: {} });
      doc.tokenStore.addSet({ id: 'dark', name: 'Dark', tokens: {} });
      const lightId = parseTokenId('light-size');
      const darkId = parseTokenId('dark-size');
      const token = (
        id: typeof darkId,
        setId: string,
        source: string,
      ): MaterializedToken => ({
        id,
        setId,
        path: 'size',
        name: 'size',
        type: 'opacity',
        value: { type: 'opacity', source },
      });
      doc.tokenStore.setToken('light', lightId, token(lightId, 'light', '0.4'));
      doc.tokenStore.setToken('dark', darkId, token(darkId, 'dark', '0.8'));
      doc.tokenThemeStore.createGroup({ id: 'scheme', name: 'Scheme' });
      for (const name of ['light', 'dark'])
        doc.tokenThemeStore.createTokenTheme({
          id: name,
          name,
          groupId: 'scheme',
          sets: [
            {
              setId: 'light',
              status: name === 'light' ? 'enabled' : 'disabled',
            },
            { setId: 'dark', status: name === 'dark' ? 'enabled' : 'disabled' },
          ],
        });
      doc.tokenThemeStore.selectTokenTheme('scheme', 'light');
      const target = {
        kind: 'instance-layer',
        instanceId: instance.id,
        layerPath: [layerId],
      } as const;
      const runner = new WorkspaceActionRunner(doc);
      const applied = await runner.run('Bind descendant', (mutation) =>
        setPropertySource(doc, mutation, {
          pageId: page.id,
          sceneTarget: target,
          bindingTarget: { kind: 'appearance', field: 'opacity' },
          authoredSource: '{size}',
        }),
      );
      if (!applied.ok) throw applied.error.cause;
      expect(applied).toMatchObject({ ok: true, value: { ok: true } });
      const owner = Symbol('own');
      doc.tokenStore
        .getPreviewStore()
        .forOwner(owner)
        .set(token(darkId, 'dark', '0.6'));
      doc.tokenStore
        .getPreviewStore()
        .forOwner(Symbol('private'))
        .set(token(darkId, 'dark', '0.99'));
      const before = Y.encodeStateAsUpdate(doc.ydoc);
      const history = doc.undo.undoStackLength;
      const plan = planValueSourcePreviews(doc, ['size'], {
        previewSelection: { kind: 'owner', owner },
      });
      const patch = plan?.get(page.id)?.get(instance.id);
      expect(
        getInstancePropertyOverride(
          patch?.instanceOverrides?.properties ?? [],
          [layerId],
          OPACITY,
        )?.value,
      ).toMatchObject({ kind: 'value', value: 0.6 });
      expect(plan?.get(page.id)?.has(sibling.id)).toBe(false);
      expect(plan?.get(page.id)?.has(child.id)).toBe(false);
      expect(Y.encodeStateAsUpdate(doc.ydoc)).toEqual(before);
      expect(doc.undo.undoStackLength).toBe(history);
      await runner.run('Commit token', (mutation) => {
        mutation
          .tokens()
          .setToken('dark', darkId, token(darkId, 'dark', '0.6'));
        propagateValueSources(doc, mutation, new Set(['size']), {
          previewSelection: { kind: 'canonical' },
        });
      });
      expect(
        getInstancePropertyOverride(
          graph.getNode(instance.id)!.components.instanceOverrides!.properties,
          [layerId],
          OPACITY,
        )?.value,
      ).toMatchObject({ kind: 'value', value: 0.6 });
    } finally {
      await doc.destroy();
    }
  });

  it('previews one effect kind without touching siblings or canonical state', async () => {
    const doc = await WorkspaceTesting.open({
      workspaceId: crypto.randomUUID(),
    });
    try {
      const page = doc.getPages()[0]!;
      const rect = createTestNode('rect', {
        effects: {
          effects: [
            { referenceId: 'first', type: 'blur', radius: 2, visible: true },
            {
              referenceId: 'second',
              type: 'dropShadow',
              radius: 1,
              visible: true,
              color: { r: 0, g: 0, b: 0, a: 1 },
              offset: { x: 0, y: 0 },
              spread: 0,
            },
          ],
        },
      });
      rect.id = 'rect';
      page.sceneGraph.addNode(rect);
      doc.tokenStore.addSet({ id: 'tokens', name: 'Tokens', tokens: {} });
      const id = parseTokenId('effect');
      const token: MaterializedToken = {
        id,
        setId: 'tokens',
        path: 'effect',
        name: 'effect',
        type: 'effect',
        value: {
          type: 'effect',
          parts: {
            type: 'innerShadow',
            color: '#ff0000ff',
            x: '1',
            y: '2',
            radius: '3',
            spread: '0',
          },
        },
      };
      doc.tokenStore.setToken('tokens', id, token);
      doc.tokenStore.setTokenSetStatus('tokens', 'enabled');
      const runner = new WorkspaceActionRunner(doc);
      const applied = await runner.run('Bind composite', (mutation) =>
        setPropertySource(doc, mutation, {
          pageId: page.id,
          sceneTarget: { kind: 'node', nodeId: rect.id },
          bindingTarget: {
            kind: 'composite',
            property: 'effect.all',
            effectKey: 'second',
          },
          authoredSource: '{effect}',
        }),
      );
      expect(applied.ok && applied.value.ok).toBe(true);
      const before = Y.encodeStateAsUpdate(doc.ydoc);
      const owner = Symbol('effect-preview');
      doc.tokenStore
        .getPreviewStore()
        .forOwner(owner)
        .set({
          ...token,
          value: {
            type: 'effect',
            parts: { type: 'backgroundBlur', radius: '9' },
          },
        });
      const patch = planValueSourcePreviews(doc, ['effect'], {
        previewSelection: { kind: 'owner', owner },
      })
        ?.get(page.id)
        ?.get(rect.id);
      expect(patch?.effects?.effects).toEqual([
        { referenceId: 'first', type: 'blur', radius: 2, visible: true },
        {
          referenceId: 'second',
          type: 'backgroundBlur',
          radius: 9,
          visible: true,
        },
      ]);
      expect(Y.encodeStateAsUpdate(doc.ydoc)).toEqual(before);
    } finally {
      await doc.destroy();
    }
  });

  it('uses canonical transform write normalization for fractional token extents', async () => {
    const doc = await WorkspaceTesting.open({
      workspaceId: crypto.randomUUID(),
    });
    try {
      const page = doc.getPages()[0]!;
      const rect = createTestNode('rect', {
        valueSources: { sources: { 'transform:width': { source: '{size}' } } },
      });
      rect.id = 'rect';
      page.sceneGraph.addNode(rect);
      doc.tokenStore.addSet({ id: 'tokens', name: 'Tokens', tokens: {} });
      const id = parseTokenId('size');
      const token: MaterializedToken = {
        id,
        setId: 'tokens',
        path: 'size',
        name: 'size',
        type: 'number',
        value: { type: 'number', source: '10' },
      };
      doc.tokenStore.setToken('tokens', id, token);
      doc.tokenStore.setTokenSetStatus('tokens', 'enabled');
      const owner = Symbol('fractional');
      doc.tokenStore
        .getPreviewStore()
        .forOwner(owner)
        .set({ ...token, value: { type: 'number', source: '12.6' } });
      expect(
        planValueSourcePreviews(doc, ['size'], {
          previewSelection: { kind: 'owner', owner },
        })
          ?.get(page.id)
          ?.get('rect'),
      ).toMatchObject({ transform: { width: 13 } });
      await new WorkspaceActionRunner(doc).run(
        'Commit fractional size',
        (mutation) => {
          mutation.tokens().setToken('tokens', id, {
            ...token,
            value: { type: 'number', source: '12.6' },
          });
          propagateValueSources(doc, mutation, new Set(['size']), {
            previewSelection: { kind: 'canonical' },
          });
        },
      );
      expect(page.sceneGraph.getNode('rect')?.components.transform.width).toBe(
        13,
      );
    } finally {
      await doc.destroy();
    }
  });

  it('bounds derived graph writes during collection and omits the entire pose', async () => {
    const doc = await WorkspaceTesting.open({
      workspaceId: crypto.randomUUID(),
    });
    try {
      const page = doc.getPages()[0]!;
      await doc.atomic('Seed bounded geometry', () =>
        page.sceneGraph.batchUpdate(() => {
          for (let i = 0; i < 5000; i++) {
            const node = createTestNode(
              'rect',
              i === 0
                ? {
                    valueSources: {
                      sources: { 'transform:width': { source: '{size}' } },
                    },
                  }
                : {},
            );
            node.id = `node-${i}`;
            page.sceneGraph.addNode(node);
          }
        }),
      );
      doc.tokenStore.addSet({ id: 'tokens', name: 'Tokens', tokens: {} });
      const id = parseTokenId('size');
      doc.tokenStore.setToken('tokens', id, {
        id,
        setId: 'tokens',
        path: 'size',
        name: 'size',
        type: 'number',
        value: { type: 'number', source: '20' },
      });
      doc.tokenStore.setTokenSetStatus('tokens', 'enabled');
      const before = Y.encodeStateAsUpdate(doc.ydoc);
      let attempts = 0;
      const pose = planValueSourcePreviews(doc, ['size'], {
        previewSelection: { kind: 'canonical' },
        onConsumersResolved: (_pageId, graph) => {
          for (const nodeId of graph.getRootIds()) {
            attempts++;
            graph.updateComponent(nodeId, 'transform', { width: 30 });
          }
        },
      });
      expect(pose).toBeNull();
      expect(attempts).toBe(4097);
      expect(Buffer.compare(Y.encodeStateAsUpdate(doc.ydoc), before)).toBe(0);
    } finally {
      await doc.destroy();
    }
  });

  it('rejects whole poses beyond 64 pages before graph preparation', async () => {
    const doc = await WorkspaceTesting.open({
      workspaceId: crypto.randomUUID(),
    });
    try {
      doc.tokenStore.addSet({ id: 'tokens', name: 'Tokens', tokens: {} });
      const id = parseTokenId('size');
      const token: MaterializedToken = {
        id,
        setId: 'tokens',
        path: 'size',
        name: 'size',
        type: 'number',
        value: { type: 'number', source: '20' },
      };
      doc.tokenStore.setToken('tokens', id, token);
      doc.tokenStore.setTokenSetStatus('tokens', 'enabled');
      const owner = Symbol('bounded');
      doc.tokenStore
        .getPreviewStore()
        .forOwner(owner)
        .set({ ...token, value: { type: 'number', source: '30' } });
      const addConsumer = (pageId: string) => {
        const node = createTestNode('rect', {
          valueSources: {
            sources: { 'transform:width': { source: '{size}' } },
          },
        });
        doc.getPage(pageId)!.sceneGraph.addNode(node);
      };
      for (let i = 0; i < 64; i++)
        addConsumer(i === 0 ? doc.getPages()[0]!.id : doc.addPage(String(i)));
      expect(
        planValueSourcePreviews(doc, ['size'], {
          previewSelection: { kind: 'owner', owner },
        })?.size,
      ).toBe(64);
      addConsumer(doc.addPage('65'));
      const before = Y.encodeStateAsUpdate(doc.ydoc);
      expect(
        planValueSourcePreviews(doc, ['size'], {
          previewSelection: { kind: 'owner', owner },
        }),
      ).toBeNull();
      expect(Y.encodeStateAsUpdate(doc.ydoc)).toEqual(before);
    } finally {
      await doc.destroy();
    }
  });
});
