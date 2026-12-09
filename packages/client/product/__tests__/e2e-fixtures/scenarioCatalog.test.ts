import {
  createTestComponentIndex,
  createStandaloneSceneGraph,
  createStandaloneTokenStore,
} from '@repo/engine/testing';
import { createNode, textFragmentToPmJson } from '@repo/engine/nodes';
import {
  getIntersectionArea,
  getNodeRotatedVisualBounds,
} from '@repo/engine/geometry';
import {
  componentLayerId,
  resolveInstanceTree,
  variantAxisId,
} from '@repo/engine/scene';
import { describe, expect, expectTypeOf, it } from 'vitest';
import {
  E2E_SCENARIOS,
  E2E_SCENARIO_ENTRIES,
  E2E_WORKSPACE,
  INITIAL_E2E_SCENARIO,
  SELECTION_TRANSFORM_E2E_CASES,
  TEXT_PROPERTIES_PROBE_REGION,
  TOKENS_CHROME_RECTS,
  TOKENS_LIBRARY_BY_PATH,
  TOKENS_LIBRARY_BY_TYPE,
  TOKENS_LIBRARY_CASES,
  TOKENS_LIBRARY_ENTRIES,
  TOKENS_LIBRARY_SETS,
  type E2EScenarioId,
} from '@/features/e2e-fixtures/scenarioCatalog';
import { sceneFingerprint } from '@/features/e2e-fixtures/scenarioWorkspace';
import { isRGBA, rgbaToHex8 } from '@repo/paint';
import { TOKEN_DOMAIN, validateTokenValue } from '@repo/engine/tokens';

type TestGraph = ReturnType<typeof createStandaloneSceneGraph>;

const TRANSFORM_E2E_FIXTURES = [
  {
    type: 'rect',
    name: 'Modifier Resize Rect',
    parentName: null,
    transform: { x: 300, y: 120, width: 300, height: 80, rotation: 0 },
  },
  {
    type: 'frame',
    name: 'Scoped Flip Parent A',
    parentName: null,
    transform: { x: 500, y: 350, width: 180, height: 190, rotation: 0 },
  },
  {
    type: 'rect',
    name: 'Scoped Flip A Small',
    parentName: 'Scoped Flip Parent A',
    transform: { x: 10, y: 20, width: 20, height: 30, rotation: 0 },
  },
  {
    type: 'rect',
    name: 'Scoped Flip A Large',
    parentName: 'Scoped Flip Parent A',
    transform: { x: 90, y: 110, width: 40, height: 50, rotation: 0 },
  },
  {
    type: 'frame',
    name: 'Scoped Flip Parent B',
    parentName: null,
    transform: { x: 800, y: 350, width: 220, height: 190, rotation: 0 },
  },
  {
    type: 'rect',
    name: 'Scoped Flip B Small',
    parentName: 'Scoped Flip Parent B',
    transform: { x: 20, y: 40, width: 30, height: 20, rotation: 0 },
  },
  {
    type: 'rect',
    name: 'Scoped Flip B Large',
    parentName: 'Scoped Flip Parent B',
    transform: { x: 120, y: 80, width: 50, height: 60, rotation: 0 },
  },
] as const;

const FLIP_BASELINE = {
  'Scoped Flip A Small': { x: 10, y: 20 },
  'Scoped Flip A Large': { x: 90, y: 110 },
  'Scoped Flip B Small': { x: 20, y: 40 },
  'Scoped Flip B Large': { x: 120, y: 80 },
} as const;

// Shared world hull x=510..970. Reflect each member, then return to its parent.
const FLIP_HORIZONTAL = {
  'Scoped Flip A Small': { x: 450, y: 20 },
  'Scoped Flip A Large': { x: 350, y: 110 },
  'Scoped Flip B Small': { x: -170, y: 40 },
  'Scoped Flip B Large': { x: -290, y: 80 },
} as const;

const REMOVED_TRANSFORM_FIXTURE_NAMES = [
  'Asymmetric Sibling Tall',
  'Asymmetric Sibling Wide',
  'Carry Ancestor',
  'Carry Grandchild',
  'Carry Selected Descendant',
  'Rotated Asymmetric Large',
  'Rotated Asymmetric Pair',
  'Rotated Asymmetric Small',
  'Rounded Preview Polygon',
  'Rounded Preview Star',
  'Scoped Flip Large',
  'Scoped Flip Small',
  'Single Flip Frame',
  'Single Flip Marker',
  'Two Parent Frame A',
  'Two Parent Frame B',
  'Two Parent Member A',
  'Two Parent Member B',
  'Two Scope Modifier Frame A',
  'Two Scope Modifier Frame B',
  'Two Scope Modifier Member A',
  'Two Scope Modifier Member B',
] as const;

type LocalRect = {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
};

function localRectUnion(rectangles: readonly LocalRect[]): LocalRect {
  const left = Math.min(...rectangles.map((rectangle) => rectangle.x));
  const top = Math.min(...rectangles.map((rectangle) => rectangle.y));
  const right = Math.max(
    ...rectangles.map((rectangle) => rectangle.x + rectangle.width),
  );
  const bottom = Math.max(
    ...rectangles.map((rectangle) => rectangle.y + rectangle.height),
  );
  return { x: left, y: top, width: right - left, height: bottom - top };
}

function requireSelectionTransformsScenario() {
  const scenario = E2E_SCENARIO_ENTRIES.find(
    (entry) => entry.id === 'selection-transforms',
  );
  expect(scenario, 'selection-transforms scenario is registered').toBeDefined();
  return scenario!;
}

function publicSceneSnapshot(graph: TestGraph) {
  const nodes = [...graph.getAllNodes().values()];
  const namesById = new Map(nodes.map((node) => [node.id, node.name]));
  return nodes
    .map((node) => ({
      name: node.name,
      type: node.type,
      parentName:
        node.parentId === null ? null : (namesById.get(node.parentId) ?? null),
      transform: node.components.transform,
      bounds: getNodeRotatedVisualBounds(graph, node.id),
    }))
    .sort((left, right) => left.name.localeCompare(right.name));
}

function recreateInReverseCreationOrder(source: TestGraph): TestGraph {
  const nodes = [...source.getAllNodes().values()];
  const nodesById = new Map(nodes.map((node) => [node.id, node]));
  const depth = (nodeId: string): number => {
    const parentId = nodesById.get(nodeId)?.parentId;
    return parentId === null || parentId === undefined
      ? 0
      : depth(parentId) + 1;
  };
  const reversed = createStandaloneSceneGraph();
  for (const node of nodes.toSorted((left, right) => {
    const depthDifference = depth(left.id) - depth(right.id);
    return depthDifference || right.name.localeCompare(left.name);
  })) {
    reversed.addNode({ ...node, parentId: null }, node.parentId);
  }
  return reversed;
}

function textFingerprint(options: {
  readonly autoResize: 'fixed' | 'auto-height' | 'auto-width' | 'auto-both';
  readonly x?: number;
  readonly width?: number;
  readonly height?: number;
}): string {
  const graph = createStandaloneSceneGraph();
  const text = createNode('text', {
    transform: {
      x: options.x ?? 10,
      y: 20,
      width: options.width ?? 80,
      height: options.height ?? 24,
      rotation: 0,
    },
  });
  text.id = 'projected-text';
  text.name = 'Projected text';
  // The factory attaches a text component to every text node, but the
  // component bag types it optional — every other component is optional too.
  const textComponent = text.components.text;
  if (textComponent === undefined) {
    throw new Error('A text node must carry its text component');
  }
  textComponent.autoResize = options.autoResize;
  graph.addNode(text);
  return sceneFingerprint(graph);
}

function layoutChildFingerprint(options: {
  readonly participation: 'flow' | 'absolute';
  readonly x: number;
  readonly y: number;
  readonly horizontalSizing?: 'fixed' | 'hug' | 'fill';
  readonly width?: number;
}): string {
  const graph = createStandaloneSceneGraph();
  const parent = createNode('frame', {
    transform: { x: 0, y: 0, width: 200, height: 100, rotation: 0 },
    children: {
      clipContent: false,
      flexLayout: {
        mode: 'flex',
        direction: 'horizontal',
        sizing: { horizontal: 'fixed', vertical: 'fixed' },
        alignment: { horizontal: 'start', vertical: 'start' },
        distribution: { mode: 'packed', gap: 10 },
        wrap: false,
        counterAxis: { mode: 'auto' },
        stacking: 'last-on-top',
        padding: { top: 0, right: 0, bottom: 0, left: 0 },
        strokesIncludedInLayout: false,
      },
    },
  });
  parent.id = 'layout-parent';
  parent.name = 'Layout parent';
  graph.addNode(parent);

  const child = createNode('rect', {
    transform: {
      x: options.x,
      y: options.y,
      width: options.width ?? 20,
      height: 20,
      rotation: 0,
    },
    layoutChild: {
      sizing: {
        horizontal: options.horizontalSizing ?? 'fixed',
        vertical: 'fixed',
      },
      participation: options.participation,
      bounds: { horizontal: {}, vertical: {} },
    },
  });
  child.id = 'layout-child';
  child.name = 'Layout child';
  graph.addNode(child, parent.id);
  return sceneFingerprint(graph);
}

function layoutContainerFingerprint(options: {
  readonly verticalSizing: 'fixed' | 'hug';
  readonly height: number;
}): string {
  const graph = createStandaloneSceneGraph();
  const parent = createNode('frame', {
    transform: {
      x: 0,
      y: 0,
      width: 200,
      height: options.height,
      rotation: 0,
    },
    children: {
      clipContent: false,
      flexLayout: {
        mode: 'flex',
        direction: 'vertical',
        sizing: {
          horizontal: 'fixed',
          vertical: options.verticalSizing,
        },
        alignment: { horizontal: 'start', vertical: 'start' },
        distribution: { mode: 'packed', gap: 10 },
        wrap: false,
        counterAxis: { mode: 'auto' },
        stacking: 'last-on-top',
        padding: { top: 0, right: 0, bottom: 0, left: 0 },
        strokesIncludedInLayout: false,
      },
    },
  });
  parent.id = 'layout-parent';
  parent.name = 'Layout parent';
  graph.addNode(parent);
  return sceneFingerprint(graph);
}

describe('scenarioCatalog', () => {
  it('owns one canonical workspace and the approved E2E scenarios', () => {
    expect(E2E_WORKSPACE).toEqual({
      id: 'e2e-workspace',
      name: 'E2E workspace',
    });
    expectTypeOf<keyof typeof E2E_SCENARIOS>().toEqualTypeOf<E2EScenarioId>();
    expect(Object.keys(E2E_SCENARIOS)).toEqual([
      'empty',
      'text-properties',
      'component-instance-property-overrides',
      'selection-transforms',
      'auto-layout-conformance',
      'tokens',
      'tokens-library',
    ]);
    expect(E2E_SCENARIO_ENTRIES).toEqual([
      INITIAL_E2E_SCENARIO,
      E2E_SCENARIOS['text-properties'],
      E2E_SCENARIOS['component-instance-property-overrides'],
      expect.objectContaining({ id: 'selection-transforms' }),
      expect.objectContaining({ id: 'auto-layout-conformance' }),
      expect.objectContaining({ id: 'tokens' }),
      expect.objectContaining({ id: 'tokens-library' }),
    ]);
    expect(INITIAL_E2E_SCENARIO).toMatchObject({
      id: 'empty',
      activePageKey: 'main',
      pages: [{ key: 'main', name: 'Page 1' }],
      viewport: { x: 0, y: 0, scale: 1 },
    });
    expect(E2E_SCENARIOS['text-properties']).toMatchObject({
      id: 'text-properties',
      activePageKey: 'main',
      pages: [
        { key: 'main', name: 'Page 1' },
        { key: 'secondary', name: 'Page 2' },
      ],
      viewport: { x: 0, y: 0, scale: 1 },
    });
    expect(
      E2E_SCENARIOS['component-instance-property-overrides'],
    ).toMatchObject({
      id: 'component-instance-property-overrides',
      activePageKey: 'main',
      pages: [{ key: 'main', name: 'Page 1' }],
      viewport: { x: 0, y: 0, scale: 1 },
    });
    expect(
      E2E_SCENARIO_ENTRIES.find((entry) => entry.id === 'selection-transforms'),
    ).toMatchObject({
      id: 'selection-transforms',
      activePageKey: 'main',
      pages: [{ key: 'main', name: 'Page 1' }],
      viewport: { x: 20, y: 20, scale: 0.6 },
    });
  });

  it('builds the empty scenario deterministically without product nodes', () => {
    for (let build = 0; build < 2; build += 1) {
      const graph = createStandaloneSceneGraph();
      const tokens = createStandaloneTokenStore();
      INITIAL_E2E_SCENARIO.build({
        pages: new Map([['main', graph]]),
        tokens,
      });
      expect([...graph.getAllNodes().values()]).toEqual([]);
      expect([...tokens.getSets().values()].map((set) => set.name)).toEqual([
        'global',
      ]);
    }
  });

  it('builds Auto Layout conformance input data, including component authority states', () => {
    const scenario = E2E_SCENARIOS['auto-layout-conformance'];
    const main = createStandaloneSceneGraph();
    scenario.build({
      pages: new Map([['main', main]]),
      tokens: createStandaloneTokenStore(),
    });
    const byName = new Map(
      [...main.getAllNodes().values()].map((node) => [node.name, node]),
    );

    expect(scenario).toMatchObject({
      id: 'auto-layout-conformance',
      activePageKey: 'main',
      pages: [{ key: 'main', name: 'Page 1' }],
      viewport: { x: 0, y: 0, scale: 1 },
    });
    expect(
      byName.get('AL Horizontal')?.components.children?.flexLayout,
    ).toMatchObject({ direction: 'horizontal', wrap: false });
    expect(
      byName.get('AL Wrapped')?.components.children?.flexLayout,
    ).toMatchObject({ direction: 'horizontal', wrap: true });
    expect(
      byName.get('AL Nested Outer')?.components.children?.flexLayout,
    ).toMatchObject({
      sizing: { horizontal: 'hug', vertical: 'hug' },
    });
    expect(
      byName.get('AL Nested Inner')?.components.children?.flexLayout,
    ).toMatchObject({
      sizing: { horizontal: 'hug', vertical: 'hug' },
    });
    expect(byName.get('AL Nested Outer')?.components.transform).toMatchObject({
      width: 200,
      height: 80,
    });
    expect(byName.get('AL Nested Inner')?.components.transform).toMatchObject({
      width: 180,
      height: 60,
    });
    expect(
      byName.get('AL Nested Deep')?.components.children?.flexLayout,
    ).toMatchObject({
      direction: 'vertical',
      sizing: { horizontal: 'hug', vertical: 'hug' },
    });
    expect(byName.get('AL Nested Deep')?.parentId).toBe(
      byName.get('AL Nested Inner')?.id,
    );
    expect(byName.get('AL Plain Frame')?.components.transform).toMatchObject({
      width: 150,
      height: 100,
    });
    expect(byName.get('AL Plain Frame')?.components.fills?.fills).toEqual([
      expect.objectContaining({
        opacity: 1,
        visible: true,
        paint: {
          type: 'solid',
          color: { r: 1, g: 1, b: 1, a: 1 },
        },
      }),
    ]);
    for (const name of ['AL Loose One', 'AL Loose Two', 'AL Loose Three']) {
      expect(byName.get(name)?.parentId).toBeNull();
      expect(byName.get(name)?.type).toBe('rect');
    }

    const ordinaryParent = byName.get('AL Ordinary Parent');
    const component = byName.get('AL Component Child');
    const instance = byName.get('AL Instance Child');
    expect(ordinaryParent?.components.children?.flexLayout).toBeDefined();
    expect(component?.parentId).toBe(ordinaryParent?.id);
    expect(component?.components.layoutChild).toBeDefined();
    expect(instance?.parentId).toBe(ordinaryParent?.id);
    expect(instance?.components.transform).toMatchObject({ x: 190, y: 10 });
    expect(instance?.components.instance).toEqual({
      componentSetId: component?.id,
      variantId: byName.get('AL Component Main')?.id,
    });
    expect(instance?.components.layoutChild).toBeDefined();

    const mainComponent = byName.get('AL Component Main');
    expect(mainComponent?.components.children?.flexLayout).toBeDefined();
    expect(byName.get('AL Component Nested')?.parentId).toBe(mainComponent?.id);
    expect(
      byName.get('AL Component Nested')?.components.children?.flexLayout,
    ).toBeDefined();
    expect(byName.get('AL Component Label')?.components.componentLayer).toEqual(
      { id: componentLayerId('e2e-al-component-label-layer') },
    );

    expect(
      byName.get('AL Text Parent')?.components.children?.flexLayout,
    ).toMatchObject({
      direction: 'vertical',
      sizing: { horizontal: 'fixed', vertical: 'hug' },
    });
    expect(byName.get('AL Text Auto Width')?.components.text).toMatchObject({
      autoResize: 'auto-width',
    });
    expect(
      byName.get('AL Text Auto Width')?.components.transform,
    ).toMatchObject({ x: 10, y: 10, width: 81, height: 20 });
    expect(byName.get('AL Text Auto Height')?.components.text).toMatchObject({
      autoResize: 'auto-height',
    });
    expect(
      byName.get('AL Text Auto Height')?.components.transform,
    ).toMatchObject({ x: 10, y: 40, width: 100, height: 77 });
    expect(byName.get('AL Text Fixed')?.components.text).toMatchObject({
      autoResize: 'fixed',
      textTruncation: 'ending',
      maxLines: 2,
    });
    expect(byName.get('AL Text Fixed')?.components.transform).toMatchObject({
      x: 10,
      y: 127,
      width: 100,
      height: 48,
    });
  });

  it('builds component instance override sources as deterministic ordinary scene data', () => {
    const scenario = E2E_SCENARIOS['component-instance-property-overrides'];

    for (let build = 0; build < 2; build += 1) {
      const main = createStandaloneSceneGraph();
      scenario.build({
        pages: new Map([['main', main]]),
        tokens: createStandaloneTokenStore(),
      });

      const nodesByName = new Map(
        [...main.getAllNodes().values()].map((node) => [node.name, node]),
      );
      expect([...nodesByName.keys()]).toEqual([
        'Main Component',
        'Default',
        'Content',
        'Caption',
        'Compact',
        'Compact Content',
        'Compact Caption',
        'Instance A',
        'Instance B',
        'Instance C',
        'History Sentinel',
      ]);
      // The caption is what makes this component tell the two instance paint
      // paths apart: only one of them draws text.
      expect(nodesByName.get('Caption')?.parentId).toBe(
        'e2e-component-override-content',
      );
      expect(nodesByName.get('Content')?.components.componentLayer).toEqual({
        id: componentLayerId('e2e-component-layer-content'),
      });
      expect(nodesByName.get('Caption')?.components.componentLayer).toEqual({
        id: componentLayerId('e2e-component-layer-caption'),
      });
      expect(
        nodesByName.get('Compact Content')?.components.componentLayer,
      ).toEqual(nodesByName.get('Content')?.components.componentLayer);
      expect(
        nodesByName.get('Compact Caption')?.components.componentLayer,
      ).toEqual(nodesByName.get('Caption')?.components.componentLayer);
      expect(
        nodesByName.get('Main Component')?.components.componentSet,
      ).toEqual({
        defaultVariantId: 'e2e-component-override-variant',
        variantAxes: [
          {
            id: variantAxisId('e2e-component-axis-density'),
            name: 'Density',
            values: ['Default', 'Compact'],
            defaultValue: 'Default',
          },
        ],
      });
      expect(
        nodesByName.get('Main Component')?.components.transform,
      ).toMatchObject({
        x: 60,
        y: 60,
        width: 280,
        height: 320,
      });
      expect(
        nodesByName.get('Main Component')?.components.children?.clipContent,
      ).toBe(false);
      expect(nodesByName.get('Default')?.parentId).toBe(
        'e2e-component-override-set',
      );
      expect(nodesByName.get('Default')?.components.transform).toMatchObject({
        x: 20,
        y: 20,
        width: 240,
        height: 140,
      });
      expect(nodesByName.get('Default')?.components.componentVariant).toEqual({
        coordinates: {
          [variantAxisId('e2e-component-axis-density')]: 'Default',
        },
      });
      expect(nodesByName.get('Compact')?.components.transform).toMatchObject({
        x: 20,
        y: 200,
        width: 180,
        height: 100,
      });
      expect(nodesByName.get('Compact')?.components.componentVariant).toEqual({
        coordinates: {
          [variantAxisId('e2e-component-axis-density')]: 'Compact',
        },
      });
      expect(nodesByName.get('Instance A')?.components.instance).toEqual({
        componentSetId: 'e2e-component-override-set',
        variantId: 'e2e-component-override-variant',
      });
      const componentIndex = createTestComponentIndex(main, 'main');
      for (const name of ['Instance A', 'Instance B', 'Instance C']) {
        const instance = nodesByName.get(name);
        expect(instance, `${name} exists`).toBeDefined();
        expect(
          resolveInstanceTree({
            pageId: 'main',
            graph: main,
            components: componentIndex,
            instanceId: instance!.id,
          })?.root.node.name,
        ).toBe(name);
      }
      expect(
        nodesByName.get('History Sentinel')?.components.transform.width,
      ).toBe(120);

      const variant = nodesByName.get('Default');
      // A new node's items are named by position, so the build is deterministic.
      expect(variant?.components.fills?.fills).toEqual([
        {
          referenceId: 'fill-0',
          paint: { type: 'solid', color: { r: 1, g: 0, b: 0, a: 1 } },
          opacity: 1,
          visible: true,
        },
        {
          referenceId: 'fill-1',
          paint: { type: 'solid', color: { r: 1, g: 1, b: 1, a: 1 } },
          opacity: 0.2,
          visible: true,
        },
      ]);
      expect(variant?.components.strokes?.strokes).toEqual([
        {
          referenceId: 'stroke-0',
          paint: { type: 'solid', color: { r: 0, g: 0, b: 0, a: 1 } },
          weight: { kind: 'uniform', value: 1 },
          opacity: 1,
          position: 'center',
          visible: true,
        },
        {
          referenceId: 'stroke-1',
          paint: {
            type: 'solid',
            color: {
              r: 0.5019607843137255,
              g: 0.5019607843137255,
              b: 0.5019607843137255,
              a: 1,
            },
          },
          weight: { kind: 'uniform', value: 2 },
          opacity: 1,
          position: 'center',
          visible: true,
        },
      ]);
      expect(variant?.components.effects?.effects).toEqual([
        {
          referenceId: 'effect-0',
          type: 'dropShadow',
          visible: true,
          color: { r: 0, g: 0, b: 0, a: 1 },
          offset: { x: 0, y: 4 },
          radius: 4,
          spread: 0,
        },
        { referenceId: 'effect-1', type: 'blur', visible: true, radius: 4 },
      ]);

      for (const name of ['Instance A', 'Instance B', 'Instance C']) {
        const instance = nodesByName.get(name);
        expect(instance?.components.fills).toBeUndefined();
        expect(instance?.components.strokes).toBeUndefined();
        expect(instance?.components.effects).toBeUndefined();
      }
    }
  });

  it('builds the two public transform journeys from unique names with order-independent final geometry', () => {
    const scenario = requireSelectionTransformsScenario();
    const forward = createStandaloneSceneGraph();
    scenario.build({
      pages: new Map([['main', forward]]),
      tokens: createStandaloneTokenStore(),
    });
    const reversed = recreateInReverseCreationOrder(forward);

    expect(sceneFingerprint(reversed)).toBe(sceneFingerprint(forward));
    expect(publicSceneSnapshot(reversed)).toEqual(publicSceneSnapshot(forward));

    const snapshot = publicSceneSnapshot(forward);
    expect(snapshot.map((node) => node.name)).toEqual(
      TRANSFORM_E2E_FIXTURES.map((fixture) => fixture.name).toSorted(),
    );
    expect(new Set(snapshot.map((node) => node.name)).size).toBe(
      snapshot.length,
    );
    expect(
      snapshot.map(({ name, type, parentName, transform }) => ({
        name,
        type,
        parentName,
        transform,
      })),
    ).toEqual(
      TRANSFORM_E2E_FIXTURES.toSorted((left, right) =>
        left.name.localeCompare(right.name),
      ),
    );
    expect(snapshot.map((node) => node.name)).not.toEqual(
      expect.arrayContaining([...REMOVED_TRANSFORM_FIXTURE_NAMES]),
    );

    const expectedFlipUnions = Object.fromEntries(
      ['Scoped Flip Parent A', 'Scoped Flip Parent B'].map((parentName) => [
        parentName,
        localRectUnion(
          TRANSFORM_E2E_FIXTURES.filter(
            (fixture) => fixture.parentName === parentName,
          ).map((fixture) => fixture.transform),
        ),
      ]),
    );
    const actualFlipUnions = Object.fromEntries(
      ['Scoped Flip Parent A', 'Scoped Flip Parent B'].map((parentName) => [
        parentName,
        localRectUnion(
          snapshot
            .filter((node) => node.parentName === parentName)
            .map((node) => node.transform),
        ),
      ]),
    );
    expect(actualFlipUnions).toEqual(expectedFlipUnions);

    const flipFixtures = TRANSFORM_E2E_FIXTURES.filter(
      (fixture) => fixture.name in FLIP_BASELINE,
    );
    const worldRect = (fixture: (typeof flipFixtures)[number]) => {
      const parent = TRANSFORM_E2E_FIXTURES.find(
        (candidate) => candidate.name === fixture.parentName,
      );
      if (!parent) throw new Error(`Missing parent for ${fixture.name}`);
      return {
        ...fixture.transform,
        x: fixture.transform.x + parent.transform.x,
        y: fixture.transform.y + parent.transform.y,
      };
    };
    const worldUnion = localRectUnion(flipFixtures.map(worldRect));
    const expectedHorizontalFlip = Object.fromEntries(
      flipFixtures.map((fixture) => {
        const world = worldRect(fixture);
        const parentX = world.x - fixture.transform.x;
        return [
          fixture.name,
          {
            x:
              2 * worldUnion.x +
              worldUnion.width -
              world.x -
              world.width -
              parentX,
            y: fixture.transform.y,
          },
        ];
      }),
    );
    expect(expectedHorizontalFlip).toEqual(FLIP_HORIZONTAL);
  });

  it('ignores only renderer-owned text dimensions in reset fingerprints', () => {
    expect(textFingerprint({ autoResize: 'auto-width', width: 80 })).toBe(
      textFingerprint({ autoResize: 'auto-width', width: 81 }),
    );
    expect(textFingerprint({ autoResize: 'auto-width', height: 24 })).toBe(
      textFingerprint({ autoResize: 'auto-width', height: 25 }),
    );
    expect(textFingerprint({ autoResize: 'auto-height', height: 24 })).toBe(
      textFingerprint({ autoResize: 'auto-height', height: 25 }),
    );
    expect(
      textFingerprint({ autoResize: 'auto-both', width: 80, height: 24 }),
    ).toBe(textFingerprint({ autoResize: 'auto-both', width: 81, height: 25 }));

    expect(textFingerprint({ autoResize: 'auto-height', width: 80 })).not.toBe(
      textFingerprint({ autoResize: 'auto-height', width: 81 }),
    );
    expect(textFingerprint({ autoResize: 'fixed', width: 80 })).not.toBe(
      textFingerprint({ autoResize: 'fixed', width: 81 }),
    );
    expect(textFingerprint({ autoResize: 'auto-both', x: 10 })).not.toBe(
      textFingerprint({ autoResize: 'auto-both', x: 11 }),
    );
  });

  it('ignores parent-owned flow positions but fingerprints absolute positions', () => {
    expect(
      layoutChildFingerprint({ participation: 'flow', x: 10, y: 20 }),
    ).toBe(layoutChildFingerprint({ participation: 'flow', x: 11, y: 19 }));
    expect(
      layoutChildFingerprint({ participation: 'absolute', x: 10, y: 20 }),
    ).not.toBe(
      layoutChildFingerprint({ participation: 'absolute', x: 11, y: 19 }),
    );
  });

  it('ignores layout-owned container and flow-child dimensions', () => {
    expect(
      layoutContainerFingerprint({ verticalSizing: 'hug', height: 100 }),
    ).toBe(layoutContainerFingerprint({ verticalSizing: 'hug', height: 101 }));
    expect(
      layoutContainerFingerprint({ verticalSizing: 'fixed', height: 100 }),
    ).not.toBe(
      layoutContainerFingerprint({ verticalSizing: 'fixed', height: 101 }),
    );
    expect(
      layoutChildFingerprint({
        participation: 'flow',
        horizontalSizing: 'fill',
        x: 10,
        y: 20,
        width: 20,
      }),
    ).toBe(
      layoutChildFingerprint({
        participation: 'flow',
        horizontalSizing: 'fill',
        x: 10,
        y: 20,
        width: 21,
      }),
    );
  });

  it('reserves only resolved transform rows and keeps derived reservations distinct from protected provenance', () => {
    expect(SELECTION_TRANSFORM_E2E_CASES).toEqual([
      {
        id: 'TRN-SCALE-001',
        title: 'diagonal modifier scale uses the strongest axis',
        classification: 'measured',
      },
      {
        id: 'TRN-SCALE-002',
        title:
          'rotated group scale keeps the opposite published-frame handle fixed',
        classification: 'measured',
      },
      {
        id: 'TRN-RESIZE-001',
        title:
          'Shift and Alt resize recompute uniformity and anchor at the stationary pointer',
        classification: 'owner-decided',
      },
      {
        id: 'TRN-FLIP-002B',
        title:
          'panel flip keeps single selection in place and reflects multi-selection by scope',
        classification: 'owner-decided',
      },
      {
        id: 'TRN-CARRY-001',
        title:
          'a selected descendant is transformed exactly once by its own scope',
        classification: 'derived',
      },
      {
        id: 'TRN-SCALE-003',
        title: 'a rotated-frame drag uses the published local axes',
        classification: 'derived',
      },
    ]);
    expect(SELECTION_TRANSFORM_E2E_CASES.map((entry) => entry.id)).not.toEqual(
      expect.arrayContaining<string>([
        'TRN-FLIP-001',
        'TRN-FLIP-002',
        'TRN-FLIP-002A',
        'TRN-FLIP-003',
        'TRN-GUARD-001A',
        'TRN-GUARD-001B',
      ]),
    );
  });

  it.each(['tokens', 'tokens-library'] as const)(
    'seeds the Token subjects in %s, unobscured and non-overlapping',
    (scenarioId) => {
      const scenario = E2E_SCENARIOS[scenarioId];
      expect(scenario).toMatchObject({
        id: scenarioId,
        activePageKey: 'main',
        pages: [{ key: 'main', name: 'Page 1' }],
        viewport: { x: 0, y: 0, scale: 1 },
      });

      const main = createStandaloneSceneGraph();
      scenario.build({
        pages: new Map([['main', main]]),
        tokens: createStandaloneTokenStore(),
      });
      expectTokenSubjects(main);

      const rebuilt = createStandaloneSceneGraph();
      scenario.build({
        pages: new Map([['main', rebuilt]]),
        tokens: createStandaloneTokenStore(),
      });
      expect(sceneFingerprint(rebuilt)).toBe(sceneFingerprint(main));
    },
  );

  it('leaves the authoring scenario without a single Set, which is what makes it the authoring scenario', () => {
    const tokens = createStandaloneTokenStore();
    E2E_SCENARIOS.tokens.build({
      pages: new Map([['main', createStandaloneSceneGraph()]]),
      tokens,
    });

    // Sets and Tokens are authored through the real panel by those specs, so a
    // seeded Set would let one pass without ever exercising that authoring.
    expect([...tokens.getSets().values()]).toEqual([]);
  });

  function expectTokenSubjects(main: TestGraph): void {
    const nodesByName = new Map(
      [...main.getAllNodes().values()].map((node) => [node.name, node]),
    );
    expect([...nodesByName.keys()]).toEqual([
      'Rectangle',
      'Shadowed',
      'Auto Frame',
      'Auto Item A',
      'Auto Item B',
      'Text',
      'Token Component',
      'Token Component Default',
      'Token Component Layer',
      'Token Component Alternate',
      'Token Component Layer Alternate',
      'Token Instance A',
      'Token Instance B',
    ]);

    // The exact placement, pinned. These are the numbers the chrome table in
    // the catalogue was solved for, so moving one without re-solving it fails
    // here before it can quietly read a panel's white fill on the canvas.
    for (const [name, transform] of [
      ['Rectangle', { x: 710, y: 10, width: 190, height: 130 }],
      ['Shadowed', { x: 710, y: 165, width: 190, height: 130 }],
      ['Auto Frame', { x: 430, y: 235, width: 250, height: 220 }],
      ['Text', { x: 710, y: 325, width: 140, height: 70 }],
    ] as const) {
      expect(nodesByName.get(name)?.components.transform, name).toMatchObject(
        transform,
      );
    }

    const rectangle = nodesByName.get('Rectangle');
    expect(
      rectangle?.components.fills?.fills.map((fill) => fill.paint.type),
    ).toEqual(['solid', 'solid']);
    expect(rectangle?.components.fills?.fills[0]?.paint).not.toEqual(
      rectangle?.components.fills?.fills[1]?.paint,
    );
    expect(rectangle?.components.strokes?.strokes).toHaveLength(1);
    expect(rectangle?.components.children).toBeUndefined();

    const shadowed = nodesByName.get('Shadowed');
    expect(shadowed?.components.effects?.effects).toEqual([
      expect.objectContaining({ type: 'dropShadow', visible: true }),
    ]);

    const autoFrame = nodesByName.get('Auto Frame');
    expect(autoFrame?.components.children?.flexLayout).toMatchObject({
      mode: 'flex',
      direction: 'horizontal',
      distribution: { mode: 'packed', gap: 20 },
      padding: { left: 20, top: 20 },
      sizing: { horizontal: 'fixed', vertical: 'fixed' },
    });
    for (const [name, x] of [
      ['Auto Item A', 20],
      ['Auto Item B', 100],
    ] as const) {
      const item = nodesByName.get(name);
      expect(item?.parentId).toBe(autoFrame?.id);
      // Already the geometry auto-layout resolves to, so renderer settlement
      // moves nothing the spec is about to measure.
      expect(item?.components.transform).toMatchObject({
        x,
        y: 20,
        width: 60,
        height: 60,
      });
      expect(item?.components.layoutChild).toBeDefined();
    }

    const text = nodesByName.get('Text');
    expect(text?.type).toBe('text');
    expect(
      JSON.stringify(textFragmentToPmJson(text!.components.text!.doc)),
    ).toContain('Tokens');

    const tokenVariant = nodesByName.get('Token Component Default');
    expect(nodesByName.get('Token Component')?.components.transform).toEqual({
      x: 420,
      y: 475,
      width: 140,
      height: 120,
      rotation: 0,
    });
    expect(tokenVariant?.components.transform).toMatchObject({ x: 20, y: 20 });
    const tokenLayer = main.getNode('e2e-token-component-layer');
    expect(tokenVariant?.components.children?.flexLayout).toMatchObject({
      mode: 'flex',
      direction: 'horizontal',
      distribution: { mode: 'packed', gap: 10 },
      padding: { top: 10, right: 10, bottom: 10, left: 10 },
    });
    expect(tokenLayer?.parentId).toBe(tokenVariant?.id);
    expect(tokenLayer?.components.layoutChild?.participation).toBe('flow');
    const alternateVariant = nodesByName.get('Token Component Alternate');
    expect(alternateVariant?.components.transform).toMatchObject({
      x: 20,
      y: 20,
    });
    const alternateLayer = main.getNode('e2e-token-component-layer-alt');
    expect(alternateVariant?.components.children?.flexLayout).toMatchObject({
      mode: 'flex',
      distribution: { mode: 'packed', gap: 14 },
      padding: { top: 12, right: 20, bottom: 12, left: 20 },
    });
    expect(alternateLayer?.parentId).toBe(alternateVariant?.id);
    expect(alternateLayer?.components.componentLayer).toEqual(
      tokenLayer?.components.componentLayer,
    );

    // Each subject needs a canvas of its own. The chrome floats OVER the canvas
    // instead of shrinking it, and all of it is opaque, so a subject under a
    // panel or a floating card reads as that surface's white fill to a pixel
    // probe — a green assertion about the wrong thing. Checking against every
    // measured surface rather than a pair of side margins is what makes this
    // fail on a floating card, which is how the earlier placement put the
    // Rectangle entirely beneath the Layers card.
    const { canvas, layersCardExpanded, ...occluders } = TOKENS_CHROME_RECTS;
    const roots = main
      .getRootIds()
      .map((id) => ({ id, bounds: getNodeRotatedVisualBounds(main, id) }));
    for (const { id, bounds } of roots) {
      expect(bounds.x).toBeGreaterThanOrEqual(canvas.x);
      expect(bounds.y).toBeGreaterThanOrEqual(canvas.y);
      expect(bounds.x + bounds.width).toBeLessThanOrEqual(
        canvas.x + canvas.width,
      );
      expect(bounds.y + bounds.height).toBeLessThanOrEqual(
        canvas.y + canvas.height,
      );
      expect(Math.min(bounds.width, bounds.height)).toBeGreaterThanOrEqual(40);
      for (const [surface, rect] of Object.entries(occluders)) {
        expect(
          getIntersectionArea(bounds, rect),
          `${id} sits under the ${surface}`,
        ).toBe(0);
      }
    }
    for (const [index, left] of roots.entries()) {
      for (const right of roots.slice(index + 1)) {
        expect(
          getIntersectionArea(left.bounds, right.bounds),
          `${left.id} overlaps ${right.id}`,
        ).toBe(0);
      }
    }

    // The Layers card is the one surface sized by the document it lists, so its
    // lower edge is a measurement rather than a constant: reaching an
    // auto-layout child expands the tree and pushes it down two rows. Every
    // centre a spec can aim at — the children included — has to clear that
    // reach too. The three column subjects do it structurally, by sitting to
    // the card's right, where growing downward cannot follow them.
    for (const node of main.getAllNodes().values()) {
      const bounds = getNodeRotatedVisualBounds(main, node.id);
      const centre = {
        x: bounds.x + bounds.width / 2,
        y: bounds.y + bounds.height / 2,
      };
      for (const [surface, rect] of Object.entries({
        ...occluders,
        layersCardExpanded,
      })) {
        expect(
          centre.x >= rect.x &&
            centre.x <= rect.x + rect.width &&
            centre.y >= rect.y &&
            centre.y <= rect.y + rect.height,
          `the centre of ${node.name} falls under the ${surface}`,
        ).toBe(false);
      }
    }
  }

  /**
   * A resolved value said the way the catalogue publishes it: colours as
   * eight-digit hex, everything else as-is, recursively — so a composite's
   * colour field compares the same way a scalar colour does.
   */
  function normalizeResolved(value: unknown): unknown {
    if (isRGBA(value)) return rgbaToHex8(value);
    if (Array.isArray(value)) return value.map(normalizeResolved);
    if (value !== null && typeof value === 'object') {
      return Object.fromEntries(
        Object.entries(value as Record<string, unknown>).map(([key, field]) => [
          key,
          normalizeResolved(field),
        ]),
      );
    }
    return value;
  }

  function buildTokensLibrary() {
    const main = createStandaloneSceneGraph();
    const tokens = createStandaloneTokenStore();
    E2E_SCENARIOS['tokens-library'].build({
      pages: new Map([['main', main]]),
      tokens,
    });
    return { main, tokens };
  }

  it('spreads the seeded library across one Set per status, with Core first', () => {
    const { tokens } = buildTokensLibrary();

    // Cascade order is what the panel lists, and the panel selects the FIRST
    // Set — so Core being first is why a spec that only applies Tokens opens
    // the panel already looking at the type exemplars.
    expect(
      tokens.getSetOrder().map((id) => ({
        name: tokens.getSet(id)!.name,
        status: tokens.getTokenSetStatus(id),
      })),
    ).toEqual([
      { name: 'Core', status: 'enabled' },
      { name: 'Primitives', status: 'reference-only' },
      { name: 'Retired', status: 'disabled' },
    ]);
    expect(Object.values(TOKENS_LIBRARY_SETS).map((set) => set.status)).toEqual(
      ['enabled', 'reference-only', 'disabled'],
    );
  });

  it('offers exactly one exemplar of every registered Token type, all of them applicable', () => {
    const registeredTypes = TOKEN_DOMAIN.types.map((summary) => summary.type);
    expect(registeredTypes).toHaveLength(TOKEN_DOMAIN.types.length);
    expect([...TOKENS_LIBRARY_BY_TYPE.keys()].toSorted()).toEqual(
      registeredTypes.toSorted(),
    );

    // An exemplar has to live in the enabled Set or a spec applying it is
    // asserting the reference-only refusal by accident.
    for (const [type, entry] of TOKENS_LIBRARY_BY_TYPE) {
      expect(entry.type, `${type} exemplar carries its own type`).toBe(type);
      expect(entry.setName, `${type} exemplar is applicable`).toBe(
        TOKENS_LIBRARY_SETS.core.name,
      );
    }
  });

  it('writes every published row into the document exactly as published', () => {
    const { tokens } = buildTokensLibrary();

    expect(
      new Set(TOKENS_LIBRARY_ENTRIES.map((entry) => entry.path)).size,
    ).toBe(TOKENS_LIBRARY_ENTRIES.length);

    const setIdsByName = new Map(
      [...tokens.getSets().values()].map((set) => [set.name, set.id]),
    );
    for (const entry of TOKENS_LIBRARY_ENTRIES) {
      const setId = setIdsByName.get(entry.setName);
      expect(setId, `${entry.path} names a seeded Set`).toBeDefined();
      const located = tokens.getTokenAtPath(setId!, entry.path);
      expect(located.kind, `${entry.path} is written`).toBe('Found');
      if (located.kind !== 'Found') continue;
      const token = tokens.getToken(located.tokenId);
      expect(token?.type, `${entry.path} keeps its type`).toBe(entry.type);

      // The published `source` / `parts` are what a spec reads back off the
      // panel, so they have to be the same strings the record actually holds.
      const value = token!.value;
      if (entry.parts === null) {
        expect(
          'source' in value ? value.source : null,
          `${entry.path} authored source`,
        ).toBe(entry.source);
      } else {
        expect('parts' in value ? value.parts : null).toEqual(entry.parts);
      }
      expect(
        validateTokenValue(entry.type, value).ok,
        `${entry.path} is a valid ${entry.type}`,
      ).toBe(true);
    }
  });

  it('resolves every published value to the value it publishes', () => {
    const { tokens } = buildTokensLibrary();

    for (const entry of TOKENS_LIBRARY_ENTRIES) {
      const result = tokens.resolve(entry.path);
      if (entry.resolved.kind === 'unresolvable') {
        // A disabled Set is absent from the resolution context outright, which
        // is the whole of what "disabled" means.
        expect(result.kind, `${entry.path} does not resolve`).toBe('Missing');
        continue;
      }
      expect(result.kind, `${entry.path} resolves`).toBe('Resolved');
      const resolved = normalizeResolved(
        (result as { readonly value: unknown }).value,
      );
      switch (entry.resolved.kind) {
        case 'number':
          expect(resolved, entry.path).toBe(entry.resolved.value);
          break;
        case 'boolean':
          expect(resolved, entry.path).toBe(entry.resolved.value);
          break;
        case 'color':
          expect(resolved, entry.path).toBe(entry.resolved.hex);
          break;
        case 'text':
          expect(resolved, entry.path).toBe(entry.resolved.value);
          break;
        case 'composite':
          expect(resolved, entry.path).toEqual(entry.resolved.fields);
          break;
      }
    }
  });

  it('resolves the reference chain, the expression and the modifier through the reference-only Set', () => {
    const { tokens } = buildTokensLibrary();
    const entry = (path: string) => {
      const found = TOKENS_LIBRARY_BY_PATH.get(path);
      expect(found, `${path} is published`).toBeDefined();
      return found!;
    };

    const base = entry(TOKENS_LIBRARY_CASES.referenceOnlyBase);
    const reference = entry(TOKENS_LIBRARY_CASES.reference);
    const modifier = entry(TOKENS_LIBRARY_CASES.modifier);
    const arithmetic = entry(TOKENS_LIBRARY_CASES.arithmetic);

    // The base sits in the resolution context so a Token may reference it, and
    // outside the enabled paths so a Property may not be given it. That pair is
    // what tells "reference-only works" from "reference-only is broken".
    expect(tokens.getFlatContext().has(base.path)).toBe(true);
    expect(tokens.getEnabledPaths().has(base.path)).toBe(false);
    expect(tokens.getEnabledPaths().has(reference.path)).toBe(true);

    expect(reference.source).toBe(`{${base.path}}`);
    expect(reference.resolved).toEqual(base.resolved);
    expect(modifier.source).toBe(`{${base.path}}`);
    expect(modifier.modifier).toBe('lighten 0.35');
    // The point of a modifier is that it is NOT its base.
    expect(modifier.resolved).not.toEqual(base.resolved);

    const spacingBase = entry('primitives.spacing.base');
    expect(arithmetic.source).toBe(`{${spacingBase.path}} * 2`);
    expect(arithmetic.resolved).toEqual({
      kind: 'number',
      value: (spacingBase.resolved as { readonly value: number }).value * 2,
    });
  });

  it('places a Token beside a folder rather than inside it', () => {
    const sibling = TOKENS_LIBRARY_BY_PATH.get(
      TOKENS_LIBRARY_CASES.folderSibling,
    );
    const member = TOKENS_LIBRARY_BY_PATH.get(
      TOKENS_LIBRARY_CASES.folderMember,
    );
    expect(sibling, 'the folder sibling is published').toBeDefined();
    expect(member, 'the folder member is published').toBeDefined();

    // Same parent group, different depth: the sibling is a leaf where the
    // member's own group is a folder, which is the ordering the tree decides.
    const [siblingGroup, ...siblingRest] = sibling!.path.split('.');
    const [memberGroup, memberFolder] = member!.path.split('.');
    expect(siblingGroup).toBe(memberGroup);
    expect(siblingRest).toHaveLength(1);
    expect(memberFolder).toBeDefined();
    expect(member!.path.split('.')).toHaveLength(3);
  });

  it('gives every seeded value something the subjects do not already show', () => {
    const { main, tokens } = buildTokensLibrary();
    const nodesByName = new Map(
      [...main.getAllNodes().values()].map((node) => [node.name, node]),
    );
    const resolvedNumber = (path: string) => {
      const result = tokens.resolve(path);
      expect(result.kind, path).toBe('Resolved');
      return (result as { readonly value: number }).value;
    };

    const rectangle = nodesByName.get('Rectangle')!;
    const text = nodesByName.get('Text')!;
    const autoLayout =
      nodesByName.get('Auto Frame')!.components.children!.flexLayout!;
    const firstFill = rectangle.components.fills!.fills[0]!.paint;
    const firstWeight = rectangle.components.strokes!.strokes[0]!.weight;

    // A Token that resolves to what the node already showed proves nothing when
    // it is applied, so each of these is pinned against the fixture it lands on.
    expect(firstFill.type).toBe('solid');
    expect(
      rgbaToHex8(
        (firstFill as Extract<typeof firstFill, { type: 'solid' }>).color,
      ),
    ).not.toBe(
      (
        TOKENS_LIBRARY_BY_TYPE.get('color')!.resolved as {
          readonly hex: string;
        }
      ).hex,
    );
    expect(resolvedNumber('sizing.card')).not.toBe(
      rectangle.components.transform.width,
    );
    expect(resolvedNumber('dimension.md')).not.toBe(
      rectangle.components.transform.width,
    );
    expect(resolvedNumber('number.rotation')).not.toBe(
      rectangle.components.transform.rotation,
    );
    expect(resolvedNumber('opacity.half')).not.toBe(
      rectangle.components.appearance.opacity,
    );
    // The rectangle's corners are square, so any non-zero radius Token is a
    // visible change.
    expect(rectangle.components.cornerRadius?.cornerRadius).toEqual({
      kind: 'uniform',
      value: 0,
    });
    expect(resolvedNumber('radius.lg')).toBeGreaterThan(0);
    expect(firstWeight.kind).toBe('uniform');
    expect(resolvedNumber('stroke.width.thick')).not.toBe(
      (firstWeight as Extract<typeof firstWeight, { kind: 'uniform' }>).value,
    );
    expect(resolvedNumber('spacing.lg')).not.toBe(autoLayout.distribution.gap);
    expect(resolvedNumber('spacing.double')).not.toBe(
      autoLayout.distribution.gap,
    );

    // The text node's size lives in its document's marks, which is also where
    // an applied font-size Token lands.
    const seededFontSize = JSON.stringify(
      textFragmentToPmJson(text.components.text!.doc),
    ).match(/"type":"fontSize","attrs":\{"value":(\d+)/)?.[1];
    expect(
      seededFontSize,
      'the text subject declares a font size',
    ).toBeDefined();
    expect(resolvedNumber('font.size.xl')).not.toBe(Number(seededFontSize));
    expect(resolvedNumber('font.weight.bold')).not.toBe(400);
    expect(TOKENS_LIBRARY_BY_TYPE.get('fontFamily')!.resolved).not.toEqual({
      kind: 'text',
      value: 'Inter',
    });
  });

  it('rejects duplicate public node names before they become ambiguous E2E selectors', () => {
    const graph = createStandaloneSceneGraph();
    for (const x of [0, 100]) {
      graph.addNode({
        ...createNode('rect', {
          transform: { x, y: 0, width: 50, height: 40, rotation: 0 },
        }),
        name: 'Ambiguous fixture',
      });
    }

    expect(() => sceneFingerprint(graph)).toThrow(/unique public node name/i);
  });

  it('builds every approved text-property source as ordinary deterministic product data', () => {
    const scenario = E2E_SCENARIOS['text-properties'];
    const main = createStandaloneSceneGraph();
    const secondary = createStandaloneSceneGraph();
    const tokens = createStandaloneTokenStore();

    scenario.build({
      pages: new Map([
        ['main', main],
        ['secondary', secondary],
      ]),
      tokens,
    });

    const approvedNames = [
      'T-BASE16',
      'T-BOLD30',
      'T-REG12',
      'T-MIX-INLINE',
      'T-MIX-LINES',
      'T-MIX-LINE-HEIGHT',
      'T-SAME44-A',
      'T-SAME44-B',
      'T-HIDDEN',
      'T-LOCKED',
      'T-IN-INSTANCE',
      'T-TOKEN',
      'T-DIFFERENT-TOKENS-SAME50',
      'T-TOKEN-AND-LITERAL50',
      'T-UNRESOLVABLE-TOKEN',
      'T-TYPOGRAPHY',
      'T-EXCLUDED-PROPERTIES',
      'NON-TEXT-RECT',
    ];
    const nodesByName = new Map(
      [...main.getAllNodes().values()].map((node) => [node.name, node]),
    );
    for (const name of approvedNames) {
      expect(nodesByName.has(name), `missing fixture ${name}`).toBe(true);
    }
    expect([...secondary.getAllNodes().values()]).toEqual([]);

    const base = nodesByName.get('T-BASE16');
    expect(base?.type).toBe('text');
    expect(base?.components.text?.autoResize).toBe('fixed');
    expect(base?.components.text?.verticalAlign).toBe('top');
    expect(textFragmentToPmJson(base!.components.text!.doc)).toMatchObject({
      content: [
        {
          attrs: { textAlign: 'left' },
          content: [
            {
              marks: expect.arrayContaining([
                {
                  type: 'fontFamily',
                  attrs: { value: 'Inter', tokenRef: null },
                },
                {
                  type: 'fontWeight',
                  attrs: { value: 400, tokenRef: null },
                },
                {
                  type: 'fontSize',
                  attrs: { value: 16, tokenRef: null },
                },
                {
                  type: 'lineHeight',
                  attrs: { value: { unit: 'auto' }, tokenRef: null },
                },
                {
                  type: 'letterSpacing',
                  attrs: {
                    value: { unit: 'percent', value: 0 },
                    tokenRef: null,
                  },
                },
              ]),
            },
          ],
        },
      ],
    });

    const bold = nodesByName.get('T-BOLD30');
    expect(bold?.components.text?.verticalAlign).toBe('bottom');
    expect(textFragmentToPmJson(bold!.components.text!.doc)).toMatchObject({
      content: [
        {
          attrs: { textAlign: 'right' },
          content: [
            {
              marks: expect.arrayContaining([
                {
                  type: 'fontWeight',
                  attrs: { value: 700, tokenRef: null },
                },
                {
                  type: 'fontSize',
                  attrs: { value: 30, tokenRef: null },
                },
                {
                  type: 'lineHeight',
                  attrs: {
                    value: { unit: 'px', value: 24 },
                    tokenRef: null,
                  },
                },
                {
                  type: 'letterSpacing',
                  attrs: {
                    value: { unit: 'percent', value: 5 },
                    tokenRef: null,
                  },
                },
              ]),
            },
          ],
        },
      ],
    });

    const hidden = nodesByName.get('T-HIDDEN');
    const locked = nodesByName.get('T-LOCKED');
    expect(hidden?.components.appearance.visible).toBe(false);
    expect(locked?.components.appearance.locked).toBe(true);

    expect(
      nodesByName.get('E2E text component set')?.components.transform,
    ).toMatchObject({ x: 80, y: 820, width: 220, height: 100 });
    expect(
      nodesByName.get('E2E text component variant')?.components.transform,
    ).toMatchObject({ x: 0, y: 0, width: 220, height: 100 });

    expect(
      [...tokens.getSets().values()].flatMap((set) =>
        [...set.tokens.values()].map((token) => token.path),
      ),
    ).toEqual(
      expect.arrayContaining([
        'e2e.font-size-50-a',
        'e2e.font-size-50-b',
        'e2e.typography',
      ]),
    );
  });

  it('keeps fixture geometry outside the reserved text-properties probe region', () => {
    expect(TEXT_PROPERTIES_PROBE_REGION).toEqual({
      x: 300,
      y: 520,
      width: 540,
      height: 90,
    });

    const scenario = E2E_SCENARIOS['text-properties'];
    const main = createStandaloneSceneGraph();
    const secondary = createStandaloneSceneGraph();
    scenario.build({
      pages: new Map([
        ['main', main],
        ['secondary', secondary],
      ]),
      tokens: createStandaloneTokenStore(),
    });

    for (const node of main.getAllNodes().values()) {
      const bounds = getNodeRotatedVisualBounds(main, node.id);
      const conservativeHitBounds = {
        x: bounds.x - 16,
        y: bounds.y - 16,
        width: bounds.width + 32,
        height: bounds.height + 32,
      };
      expect(
        getIntersectionArea(
          conservativeHitBounds,
          TEXT_PROPERTIES_PROBE_REGION,
        ),
        `${node.name} overlaps the reserved text-properties probe region`,
      ).toBe(0);
    }
  });
});
