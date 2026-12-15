import { describe, expect, it } from 'vitest';
import { createTestNode } from '@repo/engine/testing';
import {
  componentLayerId,
  nodeSceneTarget,
  type ResolvedSceneTarget,
} from '@repo/engine/scene';
import type { EditTargetContext } from '@repo/engine/nodes';
import {
  createPropertyPanelSelection,
  PROPERTY_PANEL_SECTIONS,
  resolvePanelProperty,
} from '@/features/editor/ui/properties/propertyPanelRegistry';
import { PROPERTY_TARGET } from '@/features/editor/ui/properties/propertyTargets';
import { DEFAULT_FLEX_LAYOUT } from '@repo/engine/layout';
import { autoLayoutCreationAvailability } from '@/features/editor/core/operations/autoLayoutSelectionAction';

function ordinary(node = createTestNode('frame')): ResolvedSceneTarget {
  return {
    target: nodeSceneTarget(node.id),
    node,
    sourceNode: node,
    rootInstance: undefined,
    layerPath: [],
    parentTarget: null,
    clipChain: [],
    worldAffine: { a: 1, b: 0, c: 0, d: 1, tx: 0, ty: 0 },
  };
}

function instanceLayer(node = createTestNode('frame')): EditTargetContext {
  return {
    target: {
      kind: 'instance-layer',
      instanceId: 'instance',
      layerPath: [componentLayerId('layer')],
    },
    node,
  };
}

describe('propertyPanelRegistry', () => {
  it('resolves only requested properties and shares their results with section discovery', () => {
    const node = createTestNode('rect');
    const components = node.components;
    let reads = 0;
    Object.defineProperty(node, 'components', {
      get() {
        reads += 1;
        return components;
      },
    });
    const target = ordinary(node);
    const selection = createPropertyPanelSelection([target]);
    expect(reads).toBe(0);
    const width = selection.property(PROPERTY_TARGET.transform.width);
    expect(reads).toBeGreaterThan(0);
    const sections = selection.sections;
    const afterSections = reads;
    expect(selection.property(PROPERTY_TARGET.transform.width)).toBe(width);
    expect(selection.property(PROPERTY_TARGET.transform.height).supported).toBe(
      true,
    );
    expect(selection.sections).toBe(sections);
    expect(reads).toBe(afterSections);
  });

  it('drops cached decisions on disposal and reads the immutable selection without retaining new results', () => {
    const selection = createPropertyPanelSelection([
      ordinary(createTestNode('rect')),
    ]);
    const width = selection.property(PROPERTY_TARGET.transform.width);
    const sections = selection.sections;
    selection.dispose();
    selection.dispose();
    expect(selection.disposed).toBe(true);
    const after = selection.property(PROPERTY_TARGET.transform.width);
    expect(after).toEqual(width);
    expect(after).not.toBe(width);
    expect(selection.property(PROPERTY_TARGET.transform.width)).not.toBe(after);
    expect(selection.sections).toEqual(sections);
    expect(selection.sections).not.toBe(sections);
  });

  it('allows an instance wrapper, and a locked one, without bypassing read-only documents or protected internals', () => {
    const root = ordinary(
      createTestNode('frame', {
        instance: { componentSetId: 'set', variantId: 'variant' },
      }),
    );
    expect(autoLayoutCreationAvailability([root]).decision).toEqual({
      enabled: true,
    });
    expect(
      autoLayoutCreationAvailability([{ ...root, readOnly: true }]).decision,
    ).toEqual({ enabled: false, reason: 'read-only' });
    const locked = ordinary(
      createTestNode('frame', {
        instance: { componentSetId: 'set', variantId: 'variant' },
        appearance: { locked: true },
      }),
    );
    // A lock protects the canvas; the properties panel still edits.
    expect(autoLayoutCreationAvailability([root, locked]).decision).toEqual({
      enabled: true,
    });
    expect(
      autoLayoutCreationAvailability([root, instanceLayer()]).decision,
    ).toEqual({ enabled: false, reason: 'restricted-by-instance' });
  });

  it('keeps Product metadata limited to a stable render order', () => {
    expect(PROPERTY_PANEL_SECTIONS.map(({ id }) => id)).toEqual([
      'transform',
      'layoutGrid',
      'radialShape',
      'fill',
      'stroke',
      'cornerRadius',
      'text',
      'effects',
      'appearance',
      'behavior',
      'image',
      'export',
    ]);
  });

  it('derives ordinary support and partial optional components from Engine', () => {
    const withFill = createTestNode('rect');
    const withoutFill = createTestNode('rect');
    delete withoutFill.components.fills;
    const targets = [ordinary(withFill), ordinary(withoutFill)];

    expect(resolvePanelProperty(targets, PROPERTY_TARGET.fills)).toMatchObject({
      supported: true,
      decision: { enabled: true },
    });
    expect(
      createPropertyPanelSelection(targets).sections.map(({ id }) => id),
    ).toContain('fill');
  });

  it('hides a property unsupported by any member of a mixed selection', () => {
    const targets = [
      ordinary(createTestNode('rect')),
      ordinary(createTestNode('line')),
    ];

    expect(resolvePanelProperty(targets, PROPERTY_TARGET.fills)).toEqual({
      supported: false,
      decision: { enabled: false, reason: 'mixed-selection' },
    });
  });

  it('keeps a shared property visible but disabled for mixed edit capability', () => {
    const targets = [
      ordinary(createTestNode('rect')),
      instanceLayer(createTestNode('rect')),
    ];

    expect(
      resolvePanelProperty(targets, PROPERTY_TARGET.transform.width),
    ).toEqual({
      supported: true,
      decision: { enabled: false, reason: 'mixed-selection' },
    });
  });

  it('keeps allowed instance-layer properties enabled and restricted properties disabled', () => {
    const target = instanceLayer(
      createTestNode('frame', {
        children: {
          clipContent: false,
          flexLayout: DEFAULT_FLEX_LAYOUT,
        },
      }),
    );

    const blocked = [
      PROPERTY_TARGET.transform.x,
      PROPERTY_TARGET.transform.y,
      PROPERTY_TARGET.transform.width,
      PROPERTY_TARGET.transform.height,
      PROPERTY_TARGET.transform.rotation,
      PROPERTY_TARGET.transform.flipHorizontal,
      PROPERTY_TARGET.constraints.horizontal,
      PROPERTY_TARGET.constraints.vertical,
      PROPERTY_TARGET.children.flexLayout,
      PROPERTY_TARGET.children.flexLayoutLeaf.direction,
      PROPERTY_TARGET.children.flexLayoutLeaf.wrap,
      ...Object.values(PROPERTY_TARGET.layoutChild),
    ];
    for (const property of blocked) {
      expect(resolvePanelProperty([target], property)).toMatchObject({
        supported: true,
        decision: { enabled: false, reason: 'restricted-by-instance' },
      });
    }
    for (const allowed of [
      PROPERTY_TARGET.name,
      PROPERTY_TARGET.fills,
      PROPERTY_TARGET.children.clipContent,
      PROPERTY_TARGET.children.flexLayoutLeaf.distribution.gap,
      PROPERTY_TARGET.children.flexLayoutLeaf.padding.left,
    ]) {
      expect(resolvePanelProperty([target], allowed)).toMatchObject({
        supported: true,
        decision: { enabled: true },
      });
    }
  });

  it('allows instance text content while disabling auto-resize ownership', () => {
    const target = instanceLayer(createTestNode('text'));

    expect(
      resolvePanelProperty([target], PROPERTY_TARGET.text.content),
    ).toMatchObject({
      supported: true,
      decision: { enabled: true },
    });
    expect(
      resolvePanelProperty([target], PROPERTY_TARGET.text.autoResize),
    ).toMatchObject({
      supported: true,
      decision: { enabled: false, reason: 'restricted-by-instance' },
    });
  });
});
