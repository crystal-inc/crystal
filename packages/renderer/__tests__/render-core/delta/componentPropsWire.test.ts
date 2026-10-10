import { describe, expect, it } from 'vitest';
import {
  createStandaloneSceneGraph,
  createTestNode,
} from '@repo/engine/testing';
import { DeltaWireRegistry } from '../../../src/render-core/delta/deltaWireRegistry';
import { instanceComponentPropsSection } from '../../../src/render-core/delta/componentPropsWire';

// The panel writes an instance's property value as a ROOT instance override
// (`instanceOverrides`, layer path []), which is what Reset instance clears.
// The engine resolves values over those overrides; the wire must send the same
// effective values, or render-core paints the default the user switched off.
describe('instance component-property values on the wire', () => {
  function scene(instanceComponents: Record<string, unknown>) {
    const graph = createStandaloneSceneGraph();
    const variant = createTestNode('frame');
    graph.addNode(variant, null);
    const set = createTestNode('frame', {
      componentSet: { defaultVariantId: variant.id, variantAxes: [] },
      componentPropertyDefs: {
        definitions: [
          { id: 'icon', name: 'Icon', type: 'boolean', defaultValue: true },
          { id: 'label', name: 'Label', type: 'text', defaultValue: 'Buy' },
        ],
      },
    });
    graph.addNode(set, null);
    const instance = createTestNode('frame', {
      instance: { componentSetId: set.id, variantId: variant.id },
      ...instanceComponents,
    });
    graph.addNode(instance, null);
    const registry = new DeltaWireRegistry();
    const section = instanceComponentPropsSection(
      graph.getNode(instance.id)!,
      graph,
      registry,
    );
    const values = section?.role === 'instance' ? section.values : [];
    const valueOf = (defId: string) =>
      values.find(
        (entry) => entry.defId === registry.componentPropDefIdFor(defId),
      )?.value;
    return { valueOf };
  }

  const rootOverride = (defId: string, value: string | boolean) => ({
    layerPath: [],
    property: {
      kind: 'component-field',
      component: 'componentProperties',
      path: ['values', defId],
    },
    value: { kind: 'value', value },
  });

  it('sends a value switched in the panel instead of the default', () => {
    const { valueOf } = scene({
      instanceOverrides: {
        properties: [rootOverride('icon', false), rootOverride('label', 'Go')],
      },
    });
    expect(valueOf('icon')).toEqual({ kind: 'bool', value: false });
    expect(valueOf('label')).toEqual({ kind: 'text', text: 'Go' });
  });

  it('still sends values stored on the instance itself, and defaults otherwise', () => {
    const { valueOf } = scene({
      componentProperties: { values: { label: 'Stored' } },
    });
    expect(valueOf('icon')).toEqual({ kind: 'bool', value: true });
    expect(valueOf('label')).toEqual({ kind: 'text', text: 'Stored' });
  });
});
