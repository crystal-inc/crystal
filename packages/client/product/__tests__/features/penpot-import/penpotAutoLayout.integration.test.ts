import { describe, expect, it } from 'vitest';
import { type SourceImportIR } from '@repo/engine/import';
import {
  DEFAULT_FLEX_ITEM_LAYOUT,
  DEFAULT_FLEX_LAYOUT,
  type FlexLayout,
} from '@repo/engine/layout';
import { createNode, type BaseNode } from '@repo/engine/nodes';
import {
  componentLayerId,
  LocalScene,
  resolveInstanceTreeResult,
} from '@repo/engine/scene';
import {
  createDefaultGeometryStages,
  projectSceneGeometry,
  type GeometryProjectionEnvironment,
} from '@repo/renderer/geometry-projection';
import { DeltaSerializerV2 } from '@repo/renderer/render-core/delta/DeltaSerializerV2';
import type { WorkspaceDoc } from '@repo/workspace';
import { finalizeSourceImport } from '@repo/workspace/operations';
import { WorkspaceTesting } from '@repo/workspace/testing';
import { normalizePenpotAutoLayout } from '@/features/penpot-import/normalizeAutoLayout';
import { settlePenpotAutoLayout } from '@/features/penpot-import/settleAutoLayout';

const geometryEnvironment: GeometryProjectionEnvironment = {
  createMeasureContext: () => ({
    font: '',
    measureText: (text) => ({ width: text.length * 10 }),
  }),
  resolveFontCoverageFallback: (runs) => [...runs],
  segmentGraphemes: (text) => Array.from(text, (_, index) => index),
  resolveAutoLayoutBaseline: () => undefined,
  compareCodeUnits: (left, right) => (left < right ? -1 : left > right ? 1 : 0),
  createStages: createDefaultGeometryStages,
};

function fixedStartLayout(overrides: Partial<FlexLayout> = {}): FlexLayout {
  return {
    ...DEFAULT_FLEX_LAYOUT,
    sizing: { horizontal: 'fixed', vertical: 'fixed' },
    padding: { top: 0, right: 0, bottom: 0, left: 0 },
    distribution: { mode: 'packed', gap: 0 },
    ...overrides,
  };
}

function childManifest(
  nodes: readonly BaseNode[],
): ReadonlyMap<string, readonly string[]> {
  return new Map(
    nodes.map((parent) => [
      parent.id,
      nodes
        .filter((node) => node.parentId === parent.id)
        .map((node) => node.id),
    ]),
  );
}

function expectRenderablePage(doc: WorkspaceDoc): void {
  const page = doc.getPages()[0]!;
  const serializer = new DeltaSerializerV2(
    page.sceneGraph,
    new LocalScene(page.sceneGraph),
    {
      pageId: page.id,
      components: doc.componentIndex,
    },
  );
  try {
    const bulk = serializer.serializeBulk();
    expect(serializer.serializeBulk()).toEqual(bulk);
  } finally {
    serializer.dispose();
  }
}

describe('Penpot boundary → SourceIR → current geometry projection', () => {
  it('settles a Fill instance occurrence against its parent-owned width', async () => {
    const variantId = 'fill-variant';
    const componentSet = createNode('frame', {
      componentSet: { defaultVariantId: variantId, variantAxes: [] },
    });
    componentSet.id = 'fill-set';
    const variant = createNode('frame', {
      transform: { x: 0, y: 0, width: 40, height: 20 },
      componentVariant: { coordinates: {} },
    });
    variant.id = variantId;
    variant.parentId = componentSet.id;
    const variantLayout = fixedStartLayout();
    variant.components.children = {
      ...variant.components.children,
      flexLayout: variantLayout,
    };
    const sourceChild = createNode('rect', {
      transform: { x: 0, y: 0, width: 40, height: 20 },
      componentLayer: { id: componentLayerId('fill-layer') },
    });
    sourceChild.id = 'fill-source-child';
    sourceChild.parentId = variant.id;
    sourceChild.components.layoutChild = {
      ...DEFAULT_FLEX_ITEM_LAYOUT,
      sizing: { horizontal: 'fill', vertical: 'fixed' },
    };

    const container = createNode('frame', {
      transform: { x: 0, y: 0, width: 200, height: 20 },
    });
    container.id = 'fill-container';
    const instance = createNode('frame', {
      transform: { x: 0, y: 0, width: 40, height: 20 },
      instance: { componentSetId: componentSet.id, variantId },
    });
    instance.id = 'fill-instance';
    instance.parentId = container.id;

    const normalized = normalizePenpotAutoLayout({
      kind: 'penpot-source',
      container,
      source: {
        bounds: { x: 0, y: 0, width: 200, height: 20 },
        direction: 'row',
        wrap: 'nowrap',
        justifyContent: 'start',
        alignItems: 'start',
        alignContent: 'start',
        horizontalSizing: 'fix',
        verticalSizing: 'fix',
        padding: { top: 0, right: 0, bottom: 0, left: 0 },
        gap: { row: 0, column: 0 },
      },
      order: [instance.id],
      children: [
        {
          node: instance,
          bounds: { x: 0, y: 0, width: 40, height: 20 },
          horizontalSizing: 'fill',
          verticalSizing: 'fix',
          alignSelf: 'auto',
          absolute: false,
          hidden: false,
          margin: { top: 0, right: 0, bottom: 0, left: 0 },
        },
      ],
    });
    expect(normalized.status).toBe('normalized');
    if (normalized.status !== 'normalized') return;
    const sourceNodes = [
      normalized.container,
      ...normalized.children,
      componentSet,
      variant,
      sourceChild,
    ];
    const settled = settlePenpotAutoLayout({
      normalized,
      pageId: 'fill-page',
      nodes: sourceNodes,
      rootIds: [normalized.container.id, componentSet.id],
      childIdsByParent: childManifest(sourceNodes),
      environment: geometryEnvironment,
    });

    expect(settled.status).toBe('settled');
    if (settled.status !== 'settled') return;
    expect(settled.componentOccurrences).toBe(1);
    expect(settled.passes).toBeLessThanOrEqual(8 * 8);
    expect(settled.children[0]?.components.transform.width).toBe(200);

    const ir: SourceImportIR = {
      pages: [
        {
          meta: { name: 'Fill occurrence' },
          nodes: settled.nodes,
          rootIds: settled.rootIds,
          imageNodeAssets: new Map(),
        },
      ],
      assets: new Map(),
      warnings: [],
    };
    const doc = await WorkspaceTesting.open({
      workspaceId: 'penpot-fill-occurrence-settlement',
    });
    await finalizeSourceImport(doc, ir, { label: 'Import Penpot file' });
    expectRenderablePage(doc);
    const graph = doc.getPages()[0]!.sceneGraph;
    const occurrence = resolveInstanceTreeResult({
      pageId: doc.getPages()[0]!.id,
      graph,
      components: doc.componentIndex,
      instanceId: instance.id,
    });
    expect(occurrence.status).toBe('resolved');
    expect(
      occurrence.status === 'resolved' &&
        occurrence.tree.layers.find(
          ({ sourceNode }) => sourceNode.id === sourceChild.id,
        )?.node.components.transform.width,
    ).toBe(200);
  });

  it('settles nested Hug/text changes through only the current Crystal projector', async () => {
    const outer = createNode('frame', {
      transform: { x: 0, y: 0, width: 1, height: 20 },
    });
    outer.id = 'outer';
    const outerLayout = fixedStartLayout({
      sizing: { horizontal: 'hug', vertical: 'fixed' },
      distribution: { mode: 'packed', gap: 5 },
    });
    outer.components.children = {
      ...outer.components.children,
      flexLayout: outerLayout,
    };

    const container = createNode('frame', {
      transform: { x: 0, y: 0, width: 100, height: 20 },
    });
    container.id = 'container';
    container.parentId = outer.id;
    container.components.layoutChild = { ...DEFAULT_FLEX_ITEM_LAYOUT };

    const nested = createNode('frame', {
      transform: { x: 0, y: 0, width: 60, height: 20 },
      componentProperties: { values: { density: 'compact' } },
    });
    nested.id = 'nested';
    nested.parentId = container.id;
    const nestedLayout = fixedStartLayout({
      sizing: { horizontal: 'hug', vertical: 'hug' },
    });
    nested.components.children = {
      ...nested.components.children,
      flexLayout: nestedLayout,
    };

    const sibling = createNode('rect', {
      transform: { x: 65, y: 0, width: 20, height: 10 },
    });
    sibling.id = 'sibling';
    sibling.parentId = container.id;

    const text = createNode(
      'text',
      {
        transform: { x: 0, y: 0, width: 20, height: 10 },
      },
      {
        content: { textContent: 'Hi' },
      },
    );
    text.id = 'text';
    text.parentId = nested.id;
    text.components.layoutChild = { ...DEFAULT_FLEX_ITEM_LAYOUT };

    const variantId = 'button-variant';
    const componentSet = createNode('frame', {
      componentSet: { defaultVariantId: variantId, variantAxes: [] },
      componentPropertyDefs: {
        definitions: [
          {
            id: 'show-label',
            name: 'Show label',
            type: 'boolean',
            defaultValue: true,
          },
        ],
      },
    });
    componentSet.id = 'button-set';
    const variant = createNode('frame', {
      transform: { x: 0, y: 0, width: 85, height: 20 },
      componentVariant: { coordinates: {} },
    });
    variant.id = variantId;
    variant.parentId = componentSet.id;
    const variantLayout = fixedStartLayout({
      sizing: { horizontal: 'hug', vertical: 'fixed' },
    });
    variant.components.children = {
      ...variant.components.children,
      flexLayout: variantLayout,
    };
    const labelLayerId = componentLayerId('button-label');
    const label = createNode('rect', {
      transform: { x: 0, y: 0, width: 40, height: 20 },
      componentLayer: { id: labelLayerId },
    });
    label.id = 'button-label-source';
    label.parentId = variant.id;
    label.components.layoutChild = { ...DEFAULT_FLEX_ITEM_LAYOUT };
    const conditionalLayerId = componentLayerId('conditional-label');
    const conditionalLabel = createNode('rect', {
      transform: { x: 45, y: 0, width: 40, height: 20 },
      componentLayer: { id: conditionalLayerId },
      componentPropertyRefs: { visible: 'show-label' },
    });
    conditionalLabel.id = 'conditional-label-source';
    conditionalLabel.parentId = variant.id;
    conditionalLabel.components.layoutChild = { ...DEFAULT_FLEX_ITEM_LAYOUT };
    const instance = createNode('frame', {
      transform: { x: 105, y: 0, width: 85, height: 20 },
      instance: { componentSetId: componentSet.id, variantId: variant.id },
      instanceOverrides: {
        properties: [
          {
            layerPath: [],
            property: {
              kind: 'component-field',
              component: 'componentProperties',
              path: ['values', 'show-label'],
            },
            value: { kind: 'value', value: false },
          },
        ],
      },
    });
    instance.id = 'button-instance';
    instance.parentId = outer.id;
    instance.components.layoutChild = { ...DEFAULT_FLEX_ITEM_LAYOUT };

    const normalized = normalizePenpotAutoLayout({
      kind: 'penpot-source',
      container,
      source: {
        bounds: { x: 0, y: 0, width: 100, height: 20 },
        direction: 'row',
        wrap: 'nowrap',
        justifyContent: 'start',
        alignItems: 'start',
        alignContent: 'start',
        horizontalSizing: 'fix',
        verticalSizing: 'fill',
        padding: { top: 0, right: 0, bottom: 0, left: 0 },
        gap: { row: 0, column: 5 },
      },
      order: ['nested', 'sibling'],
      children: [
        {
          node: nested,
          bounds: { x: 0, y: 0, width: 60, height: 20 },
          horizontalSizing: 'fix',
          verticalSizing: 'fix',
          alignSelf: 'auto',
          absolute: false,
          hidden: false,
          margin: { top: 0, right: 0, bottom: 0, left: 0 },
        },
        {
          node: sibling,
          bounds: { x: 65, y: 0, width: 20, height: 10 },
          horizontalSizing: 'fix',
          verticalSizing: 'fix',
          alignSelf: 'auto',
          absolute: false,
          hidden: false,
          margin: { top: 0, right: 0, bottom: 0, left: 0 },
        },
      ],
    });
    expect(normalized.status).toBe('normalized');
    if (normalized.status !== 'normalized') return;
    expect(normalized.children[0]?.components.componentProperties).toEqual({
      values: { density: 'compact' },
    });
    const sourceNodes = [
      outer,
      normalized.container,
      ...normalized.children,
      text,
      componentSet,
      variant,
      label,
      conditionalLabel,
      instance,
    ];
    const settled = settlePenpotAutoLayout({
      normalized,
      pageId: 'penpot-import-page',
      nodes: sourceNodes,
      rootIds: [outer.id, componentSet.id],
      childIdsByParent: childManifest(sourceNodes),
      environment: geometryEnvironment,
    });
    expect(settled.status).toBe('settled');
    if (settled.status !== 'settled') return;
    expect(settled.passes).toBeGreaterThan(1);
    expect(settled.componentOccurrences).toBe(1);
    expect(
      settled.nodes.find((node) => node.id === outer.id)?.components.transform,
    ).toMatchObject({ width: 145, height: 20 });
    expect(
      settled.nodes.find((node) => node.id === instance.id)?.components
        .transform,
    ).toMatchObject({ width: 40, height: 20 });
    expect(settled.container.components.layoutChild?.sizing.vertical).toBe(
      'fill',
    );

    const ir: SourceImportIR = {
      pages: [
        {
          meta: { name: 'Penpot' },
          nodes: settled.nodes,
          rootIds: settled.rootIds,
          imageNodeAssets: new Map(),
        },
      ],
      assets: new Map(),
      warnings: settled.diagnostics.map((diagnostic) => ({
        feature: diagnostic.field,
        reason: diagnostic.reason,
      })),
    };
    const doc = await WorkspaceTesting.open({
      workspaceId: 'penpot-current-layout-settlement',
    });
    await finalizeSourceImport(doc, ir, { label: 'Import Penpot file' });
    expectRenderablePage(doc);
    const graph = doc.getPages()[0]!.sceneGraph;
    const allowedNodeIds = settled.nodes.map((node) => node.id);
    expect(
      projectSceneGeometry(graph, {
        environment: geometryEnvironment,
        allowedNodeIds,
        maxPasses: 8,
      }),
    ).toMatchObject({ patches: [], diagnostics: [] });
    const occurrence = resolveInstanceTreeResult({
      pageId: doc.getPages()[0]!.id,
      graph,
      components: doc.componentIndex,
      instanceId: instance.id,
    });
    expect(occurrence.status).toBe('resolved');
    expect(
      occurrence.status === 'resolved' &&
        occurrence.tree.layers.find(
          ({ sourceNode }) => sourceNode.id === conditionalLabel.id,
        )?.node.components.appearance.visible,
    ).toBe(false);
  });
});
