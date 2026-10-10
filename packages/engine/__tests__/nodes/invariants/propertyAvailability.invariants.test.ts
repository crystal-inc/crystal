import { fc, it } from '@fast-check/vitest';
import { expect } from 'vitest';
import {
  createNode,
  preparePropertyAvailability,
  resolvePropertyAvailability,
  type EditTargetContext,
  type PropertyTarget,
} from '../../../src/nodes';
import { componentLayerId, nodeSceneTarget } from '../../../src/scene';
import { DEFAULT_FLEX_LAYOUT } from '../../../src/layout';
const properties: readonly PropertyTarget[] = [
  { kind: 'node-field', field: 'name' },
  { kind: 'component-field', component: 'transform', path: ['width'] },
  { kind: 'component-field', component: 'appearance', path: ['locked'] },
  { kind: 'component-field', component: 'appearance', path: ['opacity'] },
  { kind: 'component-field', component: 'fills', path: ['fills'] },
  { kind: 'component-field', component: 'children', path: ['clipContent'] },
  {
    kind: 'component-field',
    component: 'children',
    path: ['flexLayout', 'distribution', 'gap'],
  },
  { kind: 'component-field', component: 'radialShape', path: ['pointCount'] },
  { kind: 'component-field', component: 'image', path: ['src'] },
  {
    kind: 'component-field',
    component: 'arrowheads',
    path: ['startArrowhead'],
  },
  { kind: 'text-field', field: 'content' },
  {
    kind: 'collection-item-field',
    component: 'fills',
    itemId: 'fill-1',
    field: 'paint',
  },
];
const spec = fc.record({
  type: fc.constantFrom(
    'rect',
    'ellipse',
    'path',
    'polygon',
    'star',
    'line',
    'arrow',
    'frame',
    'section',
    'text',
    'image',
    'slice',
    'group',
  ),
  locked: fc.boolean(),
  readOnly: fc.boolean(),
  virtual: fc.boolean(),
  instance: fc.boolean(),
  fill: fc.constantFrom('absent', 'unstamped', 'fill-1', 'fill-2'),
  children: fc.boolean(),
  omitTypeData: fc.boolean(),
});
it.prop([fc.array(spec, { maxLength: 60 })], { seed: 20261001, numRuns: 500 })(
  'prepared decision inputs preserve every direct answer and selection-order independence',
  (specs) => {
    const targets: EditTargetContext[] = specs.map((s, i) => {
      const node = createNode(s.type);
      node.id = `node-${i}`;
      if (s.instance && s.type === 'frame')
        node.components.instance = {
          componentSetId: 'component',
          variantId: 'variant',
        };
      node.components.appearance.locked = s.locked;
      if (s.fill === 'absent') delete node.components.fills;
      else
        node.components.fills = {
          fills: [
            {
              ...(s.fill === 'unstamped' ? {} : { referenceId: s.fill }),
              paint: { type: 'solid', color: { r: 1, g: 0, b: 0, a: 1 } },
              visible: true,
              opacity: 1,
            },
          ],
        };
      if (s.children)
        node.components.children = {
          clipContent: true,
          flexLayout: DEFAULT_FLEX_LAYOUT,
        };
      else delete node.components.children;
      if (s.omitTypeData) {
        delete node.components.radialShape;
        delete node.components.text;
        delete node.components.image;
        delete node.components.path;
        delete node.components.points;
        delete node.components.arrowheads;
        delete node.components.instance;
      }
      return {
        node,
        readOnly: s.readOnly,
        target: s.virtual
          ? {
              kind: 'instance-layer',
              instanceId: 'instance',
              layerPath: [componentLayerId('layer')],
            }
          : nodeSceneTarget(node.id),
      };
    });
    const prepared = preparePropertyAvailability(targets);
    const reversed = preparePropertyAvailability([...targets].reverse());
    for (const property of properties) {
      const expected = resolvePropertyAvailability({ property, targets });
      expect(prepared(property)).toEqual(expected);
      expect(reversed(property)).toEqual(expected);
    }
  },
);
