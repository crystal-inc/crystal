/**
 * A patch that changes what a slot renders and a Theme inside the new source
 * resolves the layers drawn through that slot within the same write, though the
 * graph's lifecycle hooks only reach the component index after the commit.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { WorkspaceTesting } from '@repo/workspace/testing';
import {
  setPropertySource,
  WorkspaceActionRunner,
  type WorkspaceDoc,
} from '@repo/workspace';
import { createTestNode } from '@repo/engine/testing';
import {
  componentLayerId,
  resolveSceneTarget,
  type SceneTarget,
} from '@repo/engine/scene';
import { parseTokenId } from '@repo/engine/tokens';
import { applyPatch } from '../../src/scene/applyPatch';
import type { CrystalPatch } from '../../src/diff/patch';

const docs: WorkspaceDoc[] = [];
afterEach(async () => {
  for (const doc of docs.splice(0)) await doc.destroy();
});

const NESTED = componentLayerId('nested');
const LAYER = componentLayerId('x-layer');
const target: SceneTarget = {
  kind: 'instance-layer',
  instanceId: 'i',
  layerPath: [NESTED, LAYER],
};

/** A's slot shows B through an instanceSwap default; `i` binds the slot's layer. */
async function build(
  workspaceId: string,
  backend: 'yjs' | 'compact',
): Promise<WorkspaceDoc> {
  const doc =
    backend === 'compact'
      ? await WorkspaceTesting.openCompact({ workspaceId })
      : await WorkspaceTesting.open({ workspaceId });
  docs.push(doc);
  for (const [setId, source] of [
    ['light-set', '0.2'],
    ['dark-set', '0.6'],
  ] as const) {
    doc.tokenStore.addSet({ id: setId, name: setId, tokens: {} });
    const tokenId = parseTokenId(`${setId}-size`);
    doc.tokenStore.setToken(setId, tokenId, {
      id: tokenId,
      setId,
      path: 'size',
      name: 'size',
      type: 'number',
      value: { type: 'number', source },
    });
  }
  doc.tokenThemeStore.createGroup({ id: 'scheme', name: 'Scheme' });
  for (const [id, on, off] of [
    ['light', 'light-set', 'dark-set'],
    ['dark', 'dark-set', 'light-set'],
  ] as const)
    doc.tokenThemeStore.createTokenTheme({
      id,
      name: id,
      groupId: 'scheme',
      sets: [
        { setId: on, status: 'enabled' },
        { setId: off, status: 'disabled' },
      ],
    });
  doc.tokenThemeStore.selectTokenTheme('scheme', 'light');
  const page = doc.getPages()[0]!;
  const graph = page.sceneGraph;
  await doc.atomic('Seed', () => {
    for (const id of ['b', 'c', 'd', 'a']) {
      graph.addNode(
        Object.assign(
          createTestNode('frame', {
            componentSet: { defaultVariantId: `${id}-v`, variantAxes: [] },
            ...(id === 'a'
              ? {
                  componentPropertyDefs: {
                    definitions: [
                      {
                        id: 'slot',
                        name: 'Slot',
                        type: 'instanceSwap',
                        defaultValue: 'b',
                      },
                    ],
                  },
                }
              : {}),
          }),
          { id },
        ),
      );
      graph.addNode(
        Object.assign(
          createTestNode('frame', { componentVariant: { coordinates: {} } }),
          { id: `${id}-v` },
        ),
        id,
      );
      if (id === 'a') {
        graph.addNode(
          Object.assign(
            createTestNode('frame', {
              componentLayer: { id: NESTED },
              instance: { componentSetId: 'b', variantId: 'b-v' },
              componentPropertyRefs: { mainComponent: 'slot' },
            }),
            { id: 'nested' },
          ),
          'a-v',
        );
      } else {
        // D draws no layer at the bound layer's path.
        const layer = id === 'd' ? componentLayerId('other-layer') : LAYER;
        graph.addNode(
          Object.assign(
            createTestNode('rect', { componentLayer: { id: layer } }),
            { id: `${id}-child` },
          ),
          `${id}-v`,
        );
      }
    }
    // C's second variant is already themed: it shows once it is the default.
    graph.addNode(
      Object.assign(
        createTestNode('frame', { componentVariant: { coordinates: {} } }),
        { id: 'c-v2' },
      ),
      'c',
    );
    graph.addNode(
      Object.assign(
        createTestNode('rect', {
          componentLayer: { id: LAYER },
          themeOverrides: { overrides: { scheme: 'dark' } },
        }),
        { id: 'c-child2' },
      ),
      'c-v2',
    );
    graph.addNode(
      Object.assign(
        createTestNode('frame', {
          instance: { componentSetId: 'a', variantId: 'a-v' },
          instanceOverrides: { properties: [] },
        }),
        { id: 'i' },
      ),
    );
  });
  const bound = await new WorkspaceActionRunner(doc).run('Bind', (mutation) =>
    setPropertySource(doc, mutation, {
      pageId: page.id,
      sceneTarget: target,
      bindingTarget: { kind: 'appearance', field: 'opacity' },
      authoredSource: '{size}',
    }),
  );
  if (!bound.ok || !bound.value.ok) throw new Error('bind failed');
  return doc;
}

function opacity(doc: WorkspaceDoc): number | undefined {
  const page = doc.getPages()[0]!;
  return resolveSceneTarget({
    pageId: page.id,
    graph: page.sceneGraph,
    components: doc.componentIndex,
    target,
  })?.node.components.appearance.opacity;
}

const THEME_C: CrystalPatch = [
  {
    op: 'set',
    id: 'c-child',
    attrs: { themes: { scheme: 'dark' } },
    unset: [],
  },
];
const DEFAULT_C: CrystalPatch = [
  {
    op: 'set',
    id: 'a',
    attrs: {
      propDefs: [
        { id: 'slot', name: 'Slot', type: 'instanceSwap', defaultValue: 'c' },
      ],
    },
    unset: [],
  },
];
const PROPERTY_C: CrystalPatch = [
  { op: 'set', id: 'i', attrs: { props: { slot: 'c' } }, unset: [] },
];
const DEFAULT_VARIANT_C: CrystalPatch = [
  { op: 'set', id: 'c', attrs: { defaultVariant: 'c-v2' }, unset: [] },
];
const REMOVE_DEFAULT_C: CrystalPatch = [{ op: 'remove', id: 'c-v' }];

/** Patches applied in order; the last one leaves `i`'s slot showing the dark C. */
const sequences: Record<string, readonly CrystalPatch[]> = {
  'a default swap and a Theme in the new source, one patch': [
    [...DEFAULT_C, ...THEME_C],
  ],
  'a default swap alone, the new source already themed': [THEME_C, DEFAULT_C],
  'an instance property swap alone, the new source already themed': [
    THEME_C,
    PROPERTY_C,
  ],
  "the swapped set's default variant alone": [PROPERTY_C, DEFAULT_VARIANT_C],
  "the swapped set's default variant removed": [PROPERTY_C, REMOVE_DEFAULT_C],
};

describe('applyPatch component source scope', () => {
  for (const backend of ['yjs', 'compact'] as const) {
    for (const [name, sequence] of Object.entries(sequences)) {
      it(`${name}, ${backend}`, async () => {
        const doc = await build(
          `patch-source-${backend}-${name.length}`,
          backend,
        );
        expect(opacity(doc)).toBe(0.2);
        for (const patch of sequence) {
          const result = await applyPatch(doc, patch, {
            label: 'Agent',
            authority: { kind: 'agent' },
          });
          expect(result.rejected).toEqual([]);
        }
        expect(opacity(doc)).toBe(0.6);
      });
    }
  }
});

describe('applyPatch over a binding the new source no longer draws', () => {
  for (const backend of ['yjs', 'compact'] as const) {
    it(`lands the swap and diagnoses the binding, ${backend}`, async () => {
      const doc = await build(`patch-source-stale-${backend}`, backend);
      const result = await applyPatch(
        doc,
        [{ op: 'set', id: 'i', attrs: { props: { slot: 'd' } }, unset: [] }],
        { label: 'Agent', authority: { kind: 'agent' } },
      );
      expect(result.rejected).toEqual([]);
      expect(
        doc.getPages()[0]!.sceneGraph.getNode('i')?.components
          .componentProperties?.values.slot,
      ).toBe('d');
      expect(
        doc.propertySourceDiagnostics
          .getAll()
          .map(({ consumerAddress }) => consumerAddress.sceneTarget),
      ).toEqual([target]);
    });
  }
});

describe('applyPatch over a property value that names no source', () => {
  it('settles nothing drawn through the set', async () => {
    const doc = await build('patch-source-inert', 'yjs');
    const walk = vi.spyOn(doc.componentIndex, 'getInstances');
    // `nested` sits in A's variant: settling it would visit A's instances.
    const text = await applyPatch(
      doc,
      [
        {
          op: 'set',
          id: 'nested',
          attrs: { props: { caption: 'Buy now' } },
          unset: [],
        },
      ],
      { label: 'Agent' },
    );
    expect(text.rejected).toEqual([]);
    expect(walk).not.toHaveBeenCalled();
    const swap = await applyPatch(
      doc,
      [
        {
          op: 'set',
          id: 'nested',
          attrs: { props: { caption: 'c' } },
          unset: [],
        },
      ],
      { label: 'Agent' },
    );
    expect(swap.rejected).toEqual([]);
    expect(walk).toHaveBeenCalled();
  });
});
