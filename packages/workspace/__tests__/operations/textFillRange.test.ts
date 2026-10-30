import { textFills, textFillColor, textFillOpacity } from '../_textFills';
import { describe, expect, it } from 'vitest';
import { createTestNode } from '@repo/engine/testing';
import {
  captureTextRange,
  createStandaloneTextFragment,
  textFragmentToPmJson,
} from '@repo/engine/nodes';
import { parseTokenId } from '@repo/engine/tokens';
import {
  encodeNativeSceneSnapshot,
  createNativeSceneResourceBundle,
} from '@repo/engine/serialization';
import { createWorkspaceFromNativeSnapshot } from '../../src/snapshots/createWorkspaceFromNativeSnapshot';
import * as Y from 'yjs';
import { componentLayerId, resolveSceneTarget } from '@repo/engine/scene';
import { WorkspaceTesting } from '../../src/testing';
import { WorkspaceActionRunner } from '../../src/mutations/WorkspaceActionRunner';
import { setPropertySource } from '../../src/operations/values/setPropertySource';
import { propagateValueSources } from '../../src/operations/values/propagateValueSources';
import { applyEditIntents } from '../../src/operations/applyEditIntents';

describe('text range color source execution', () => {
  it('keeps a portable imported alias attached to the original characters after a prefix insertion', async () => {
    const doc = await WorkspaceTesting.open({
      workspaceId: 'portable-text-range-source',
    });
    try {
      const page = doc.getPages()[0]!;
      const graph = page.sceneGraph;
      const node = createTestNode('text');
      node.components.text!.doc = createStandaloneTextFragment({
        type: 'doc',
        content: [
          {
            type: 'paragraph',
            content: [
              {
                type: 'text',
                text: 'red',
                marks: [
                  {
                    type: 'fills',
                    attrs: { value: textFills('#ff0000'), tokenRef: null },
                  },
                ],
              },
              {
                type: 'text',
                text: 'blue',
                marks: [
                  {
                    type: 'fills',
                    attrs: { value: textFills('#0000ff'), tokenRef: null },
                  },
                ],
              },
            ],
          },
        ],
      });
      graph.addNode(node);
      const base = {
        name: 'brand.base',
        type: 'color',
        value: { type: 'color', source: '#00ff00' },
      } as const;
      const alias = {
        name: 'brand.alias',
        type: 'color',
        value: { type: 'color', source: '{brand.base}' },
      } as const;
      const baseId = parseTokenId('portable-base');
      const aliasId = parseTokenId('portable-alias');
      doc.tokenStore.addSet({
        id: 'colors',
        name: 'Colors',
        tokens: {
          [baseId]: { ...base, id: baseId, setId: 'colors', path: base.name },
          [aliasId]: {
            ...alias,
            id: aliasId,
            setId: 'colors',
            path: alias.name,
          },
        },
      });
      const runner = new WorkspaceActionRunner(doc);
      const bound = await runner.run('Bind original text', (mutation) =>
        setPropertySource(doc, mutation, {
          pageId: page.id,
          sceneTarget: { kind: 'node', nodeId: node.id },
          bindingTarget: {
            kind: 'fill',
            fillKey: 'text-fill',
            field: 'paint',
            range: captureTextRange(
              graph.getNode(node.id)!.components.text!.doc,
              { from: 1, to: 4 },
            ),
          },
          authoredSource: '{brand.alias}',
        }),
      );
      expect(bound.ok && bound.value.ok).toBe(true);
      const imported = await createWorkspaceFromNativeSnapshot(
        encodeNativeSceneSnapshot(graph, [node.id]),
        createNativeSceneResourceBundle({
          schemaVersion: 2,
          fonts: [
            {
              id: 'Inter',
              family: 'Inter',
              weight: 400,
              style: 'normal',
              bytes: [1],
            },
          ],
          images: [],
          themes: [],
          themeGroups: [],
          activeThemes: [],
          tokenSets: [
            {
              id: 'colors',
              name: 'Colors',
              tokens: { [base.name]: base, [alias.name]: alias },
            },
          ],
        }),
      );
      try {
        const live = imported.page.sceneGraph.getNode(node.id)!.components.text!
          .doc;
        const paragraph = live.get(0);
        if (!(paragraph instanceof Y.XmlElement))
          throw new Error('Expected a text paragraph');
        const text = paragraph.get(0);
        if (!(text instanceof Y.XmlText))
          throw new Error('Expected an attributed text run');
        imported.page.sceneGraph.batchUpdate(() => text.insert(0, 'X'));
        const importedBase = [
          ...imported.workspace.tokenStore
            .getSets()
            .get('colors')!
            .tokens.values(),
        ].find((token) => token.path === base.name)!;
        const result = await new WorkspaceActionRunner(imported.workspace).run(
          'Recolor imported alias',
          (mutation) => {
            imported.workspace.tokenStore.setToken('colors', importedBase.id, {
              ...importedBase,
              value: { type: 'color', source: '#ffff00' },
            });
            return propagateValueSources(
              imported.workspace,
              mutation,
              new Set([base.name]),
            );
          },
        );
        expect(result.ok).toBe(true);
        expect(
          textFragmentToPmJson(live).content![0]!.content!.map(
            (run: {
              text: string;
              marks?: { type: string; attrs: { value?: unknown } }[];
            }) => ({
              text: run.text,
              color: textFillColor(run.marks),
            }),
          ),
        ).toEqual([
          { text: 'X', color: undefined },
          { text: 'red', color: '#ffff00ff' },
          { text: 'blue', color: '#0000ffff' },
        ]);
      } finally {
        await imported.dispose();
      }
    } finally {
      await doc.destroy();
    }
  });
  it('binds an instance run through a color alias and detaches locally without changing its source or sibling', async () => {
    const doc = await WorkspaceTesting.open({
      workspaceId: 'instance-text-range-source',
    });
    try {
      const page = doc.getPages()[0]!;
      const graph = page.sceneGraph;
      const set = createTestNode('frame', {
        componentSet: { defaultVariantId: 'variant', variantAxes: [] },
      });
      set.id = 'set';
      const variant = createTestNode('frame', {
        componentVariant: { coordinates: {} },
      });
      variant.id = 'variant';
      const layerId = componentLayerId('text-label');
      const label = createTestNode('text', { componentLayer: { id: layerId } });
      label.id = 'source-label';
      label.components.text!.doc = createStandaloneTextFragment({
        type: 'doc',
        content: [
          {
            type: 'paragraph',
            content: [
              {
                type: 'text',
                text: 'red',
                marks: [
                  {
                    type: 'fills',
                    attrs: { value: textFills('#ff0000'), tokenRef: null },
                  },
                  { type: 'fontSize', attrs: { value: 20 } },
                ],
              },
              {
                type: 'text',
                text: 'blue',
                marks: [
                  {
                    type: 'fills',
                    attrs: { value: textFills('#0000ff'), tokenRef: null },
                  },
                ],
              },
            ],
          },
        ],
      });
      const a = createTestNode('frame', {
        instance: { componentSetId: set.id, variantId: variant.id },
        instanceOverrides: { properties: [] },
      });
      a.id = 'instance-a';
      const b = createTestNode('frame', {
        instance: { componentSetId: set.id, variantId: variant.id },
        instanceOverrides: { properties: [] },
      });
      b.id = 'instance-b';
      await doc.atomic('Seed instances', () => {
        graph.addNode(set);
        graph.addNode(variant, set.id);
        graph.addNode(label, variant.id);
        graph.addNode(a);
        graph.addNode(b);
      });
      const target = {
        kind: 'instance-layer',
        instanceId: a.id,
        layerPath: [layerId],
      } as const;
      const sibling = { ...target, instanceId: b.id };
      const read = (address = target) =>
        textFragmentToPmJson(
          resolveSceneTarget({
            pageId: page.id,
            graph,
            components: doc.componentIndex,
            target: address,
          })!.node.components.text!.doc,
        ).content![0]!.content!;
      const sourceBefore = textFragmentToPmJson(
        graph.getNode(label.id)!.components.text!.doc,
      );
      const range = captureTextRange(
        graph.getNode(label.id)!.components.text!.doc,
        { from: 1, to: 4 },
      );
      doc.tokenStore.addSet({ id: 'tokens', name: 'Tokens', tokens: {} });
      const baseId = parseTokenId('base');
      const aliasId = parseTokenId('alias');
      const setBase = (source: string) =>
        doc.tokenStore.setToken('tokens', baseId, {
          id: baseId,
          setId: 'tokens',
          path: 'brand.base',
          name: 'brand.base',
          type: 'color',
          value: { type: 'color', source },
        });
      setBase('#00ff00');
      doc.tokenStore.setToken('tokens', aliasId, {
        id: aliasId,
        setId: 'tokens',
        path: 'brand.alias',
        name: 'brand.alias',
        type: 'color',
        value: { type: 'color', source: '{brand.base}' },
      });
      const runner = new WorkspaceActionRunner(doc);
      const bound = await runner.run('Bind instance run', (mutation) =>
        setPropertySource(doc, mutation, {
          pageId: page.id,
          sceneTarget: target,
          bindingTarget: {
            kind: 'fill',
            fillKey: 'text-fill',
            field: 'paint',
            range,
          },
          authoredSource: '{brand.alias}',
        }),
      );
      expect(bound.ok && bound.value.ok).toBe(true);
      expect(
        read()[0]!.marks!.find(
          (mark: { type: string }) => mark.type === 'fills',
        )!.attrs,
      ).toEqual({ value: textFills('#00ff00ff'), tokenRef: null });
      expect(
        read()[0]!.marks!.find(
          (mark: { type: string }) => mark.type === 'fontSize',
        )!.attrs.value,
      ).toBe(20);
      expect(read()[1]).toEqual(sourceBefore.content![0]!.content![1]);
      await runner.run('Set independent text opacity', (mutation) =>
        applyEditIntents(doc, mutation, {
          pageId: page.id,
          intents: [
            {
              kind: 'set-property',
              target,
              property: {
                kind: 'collection-item-field',
                component: 'fills',
                itemId: 'text-fill',
                field: 'opacity',
                range,
              },
              value: 0.5,
            },
          ],
        }),
      );
      expect(
        read()[0]!.marks!.find(
          (mark: { type: string }) => mark.type === 'fills',
        )!.attrs,
      ).toEqual({ value: textFills('#00ff00ff', 0.5), tokenRef: null });
      expect(textFillOpacity(read()[0]!.marks)).toBe(0.5);
      expect(
        doc.valueSourceIndex.getConsumersForToken('brand.alias'),
      ).toHaveLength(1);
      await runner.run('Update aliased color', (mutation) => {
        setBase('#ffff00');
        return propagateValueSources(doc, mutation, new Set(['brand.base']));
      });
      expect(
        read()[0]!.marks!.find(
          (mark: { type: string }) => mark.type === 'fills',
        )!.attrs.value,
      ).toEqual(textFills('#ffff00ff', 0.5));
      expect(textFillOpacity(read()[0]!.marks)).toBe(0.5);
      await runner.run('Detach instance run', (mutation) =>
        setPropertySource(doc, mutation, {
          pageId: page.id,
          sceneTarget: target,
          bindingTarget: {
            kind: 'fill',
            fillKey: 'text-fill',
            field: 'paint',
            range,
          },
          authoredSource: null,
        }),
      );
      expect(
        read()[0]!.marks!.find(
          (mark: { type: string }) => mark.type === 'fills',
        )!.attrs,
      ).toEqual({ value: textFills('#ffff00ff', 0.5), tokenRef: null });
      expect(textFillOpacity(read()[0]!.marks)).toBe(0.5);
      expect(
        textFragmentToPmJson(graph.getNode(label.id)!.components.text!.doc),
      ).toEqual(sourceBefore);
      expect(read(sibling)).toEqual(sourceBefore.content![0]!.content);
      expect(
        doc.valueSourceIndex.getConsumersForToken('brand.alias'),
      ).toHaveLength(0);
    } finally {
      await doc.destroy();
    }
  });
  it('binds, propagates and detaches one text run while preserving the neighbouring run', async () => {
    const doc = await WorkspaceTesting.open({
      workspaceId: 'text-range-source',
    });
    try {
      const page = doc.getPages()[0]!;
      const graph = page.sceneGraph;
      const node = createTestNode('text');
      node.components.text!.doc = createStandaloneTextFragment({
        type: 'doc',
        content: [
          {
            type: 'paragraph',
            content: [
              {
                type: 'text',
                text: 'red',
                marks: [
                  {
                    type: 'fills',
                    attrs: { value: textFills('#ff0000'), tokenRef: null },
                  },
                ],
              },
              {
                type: 'text',
                text: 'blue',
                marks: [
                  {
                    type: 'fills',
                    attrs: { value: textFills('#0000ff'), tokenRef: null },
                  },
                ],
              },
            ],
          },
        ],
      });
      await doc.atomic('Seed text', () => graph.addNode(node));
      doc.tokenStore.addSet({ id: 'tokens', name: 'Tokens', tokens: {} });
      const id = parseTokenId('brand-color');
      const setColor = (source: string) =>
        doc.tokenStore.setToken('tokens', id, {
          id,
          setId: 'tokens',
          path: 'brand.color',
          name: 'brand.color',
          type: 'color',
          value: { type: 'color', source },
        });
      setColor('#00ff00');
      const range = captureTextRange(
        graph.getNode(node.id)!.components.text!.doc,
        { from: 1, to: 4 },
      );
      const runner = new WorkspaceActionRunner(doc);
      const undoDepth = doc.undo.undoStackLength;
      const readRuns = () =>
        textFragmentToPmJson(graph.getNode(node.id)!.components.text!.doc)
          .content![0]!.content;
      const bound = await runner.run('Bind range color', (mutation) =>
        setPropertySource(doc, mutation, {
          pageId: page.id,
          sceneTarget: { kind: 'node', nodeId: node.id },
          bindingTarget: {
            kind: 'fill',
            fillKey: 'text-fill',
            field: 'paint',
            range,
          },
          authoredSource: '{brand.color}',
        }),
      );
      expect(bound.ok).toBe(true);
      if (bound.ok) expect(bound.value.ok).toBe(true);
      expect(readRuns()).toEqual([
        {
          type: 'text',
          text: 'red',
          marks: [
            {
              type: 'fills',
              attrs: { value: textFills('#00ff00ff'), tokenRef: null },
            },
          ],
        },
        {
          type: 'text',
          text: 'blue',
          marks: [
            {
              type: 'fills',
              attrs: { value: textFills('#0000ff'), tokenRef: null },
            },
          ],
        },
      ]);
      expect(doc.undo.undoStackLength).toBe(undoDepth + 1);
      await runner.run('Reapply same range source', (mutation) =>
        setPropertySource(doc, mutation, {
          pageId: page.id,
          sceneTarget: { kind: 'node', nodeId: node.id },
          bindingTarget: {
            kind: 'fill',
            fillKey: 'text-fill',
            field: 'paint',
            range,
          },
          authoredSource: '{brand.color}',
        }),
      );
      expect(doc.undo.undoStackLength).toBe(undoDepth + 1);
      await runner.run('Update color token', (mutation) => {
        setColor('#ffff00');
        return propagateValueSources(doc, mutation, new Set(['brand.color']));
      });
      expect(readRuns()![0]!.marks![0]!.attrs).toEqual({
        value: textFills('#ffff00ff'),
        tokenRef: null,
      });
      await runner.run('Detach range color', (mutation) =>
        setPropertySource(doc, mutation, {
          pageId: page.id,
          sceneTarget: { kind: 'node', nodeId: node.id },
          bindingTarget: {
            kind: 'fill',
            fillKey: 'text-fill',
            field: 'paint',
            range,
          },
          authoredSource: null,
        }),
      );
      expect(readRuns()![0]!.marks![0]!.attrs).toEqual({
        value: textFills('#ffff00ff'),
        tokenRef: null,
      });
      expect(
        doc.valueSourceIndex.getConsumersForToken('brand.color'),
      ).toHaveLength(0);
    } finally {
      await doc.destroy();
    }
  });
});
