import { textFills, textFillColor, textFillOpacity } from '../_textFills';
import { describe, expect, it } from 'vitest';
import * as Y from 'yjs';
import { createTestNode } from '@repo/engine/testing';
import {
  captureTextRange,
  createStandaloneTextFragment,
  textFragmentToPmJson,
} from '@repo/engine/nodes';
import { componentLayerId, resolveSceneTarget } from '@repo/engine/scene';
import {
  encodeNativeSceneSnapshot,
  createNativeSceneResourceBundle,
} from '@repo/engine/serialization';
import { parseTokenId } from '@repo/engine/tokens';
import { WorkspaceTesting } from '../../src/testing';
import { WorkspaceActionRunner } from '../../src/mutations/WorkspaceActionRunner';
import { createWorkspaceFromNativeSnapshot } from '../../src/snapshots/createWorkspaceFromNativeSnapshot';
import { setPropertySource } from '../../src/operations/values/setPropertySource';
import { propagateValueSources } from '../../src/operations/values/propagateValueSources';
import { applyEditIntents } from '../../src/operations/applyEditIntents';

describe('portable instance text range hydration', () => {
  it('keeps aliased range color and independent opacity on original characters after imported source insertion', async () => {
    const doc = await WorkspaceTesting.open({
      workspaceId: 'portable-instance-text-ranges',
    });
    try {
      const page = doc.getPages()[0]!;
      const graph = page.sceneGraph;
      const set = {
        ...createTestNode('frame', {
          componentSet: { defaultVariantId: 'variant', variantAxes: [] },
        }),
        id: 'set',
      };
      const variant = {
        ...createTestNode('frame', { componentVariant: { coordinates: {} } }),
        id: 'variant',
      };
      const layerId = componentLayerId('label');
      const label = {
        ...createTestNode('text', { componentLayer: { id: layerId } }),
        id: 'source',
      };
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
      const instance = {
        ...createTestNode('frame', {
          instance: { componentSetId: set.id, variantId: variant.id },
          instanceOverrides: { properties: [] },
        }),
        id: 'instance',
      };
      graph.addNode(set);
      graph.addNode(variant, set.id);
      graph.addNode(label, variant.id);
      graph.addNode(instance);
      const baseId = parseTokenId('base');
      const aliasId = parseTokenId('alias');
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
      const target = {
        kind: 'instance-layer',
        instanceId: instance.id,
        layerPath: [layerId],
      } as const;
      const runner = new WorkspaceActionRunner(doc);
      const bound = await runner.run('Bind instance run', (mutation) =>
        setPropertySource(doc, mutation, {
          pageId: page.id,
          sceneTarget: target,
          bindingTarget: {
            kind: 'fill',
            fillKey: 'text-fill',
            field: 'paint',
            range: captureTextRange(
              graph.getNode(label.id)!.components.text!.doc,
              { from: 1, to: 4 },
            ),
          },
          authoredSource: '{brand.alias}',
        }),
      );
      expect(bound.ok && bound.value.ok).toBe(true);
      const opacity = await runner.run(
        'Set independent instance opacity',
        (mutation) =>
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
                  range: captureTextRange(
                    graph.getNode(label.id)!.components.text!.doc,
                    { from: 1, to: 4 },
                  ),
                },
                value: 0.5,
              },
            ],
          }),
      );
      expect(opacity.ok).toBe(true);
      const snapshot = encodeNativeSceneSnapshot(graph, graph.getRootIds());
      const imported = await createWorkspaceFromNativeSnapshot(
        snapshot,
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
        const native = imported.page.sceneGraph;
        expect(encodeNativeSceneSnapshot(native, native.getRootIds())).toEqual(
          snapshot,
        );
        const paragraph = native.getNode(label.id)!.components.text!.doc.get(0);
        if (!(paragraph instanceof Y.XmlElement))
          throw new Error('Expected a paragraph');
        const text = paragraph.get(0);
        if (!(text instanceof Y.XmlText))
          throw new Error('Expected a text run');
        native.batchUpdate(() => text.insert(0, 'X'));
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
        const resolved = resolveSceneTarget({
          pageId: imported.page.id,
          graph: native,
          components: imported.workspace.componentIndex,
          target,
        })!;
        expect(
          textFragmentToPmJson(
            resolved.node.components.text!.doc,
          ).content![0]!.content!.map(
            (run: {
              text: string;
              marks?: { type: string; attrs: { value?: unknown } }[];
            }) => ({
              text: run.text,
              color: textFillColor(run.marks),
              opacity: textFillOpacity(run.marks),
            }),
          ),
        ).toEqual([
          { text: 'X', color: undefined, opacity: undefined },
          { text: 'red', color: '#ffff00ff', opacity: 0.5 },
          { text: 'blue', color: '#0000ffff', opacity: 1 },
        ]);
      } finally {
        await imported.dispose();
      }
    } finally {
      await doc.destroy();
    }
  });
});
