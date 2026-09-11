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
  resolvePropertyPanelSections,
} from '@/features/editor/ui/properties/propertyPanelRegistry';
import { PROPERTY_TARGET } from '@/features/editor/ui/properties/propertyTargets';

function ordinary(node = createTestNode('frame')): EditTargetContext {
  return { target: nodeSceneTarget(node.id), node };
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
    const target: ResolvedSceneTarget = {
      target: nodeSceneTarget(node.id),
      node,
      sourceNode: node,
      rootInstance: undefined,
      layerPath: [],
      parentTarget: null,
      clipChain: [],
      worldAffine: { a: 1, b: 0, c: 0, d: 1, tx: 0, ty: 0 },
    };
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

  it('keeps Product metadata limited to a stable render order', () => {
    expect(PROPERTY_PANEL_SECTIONS.map(({ id }) => id)).toEqual([
      'transform',
      'layoutGrid',
      'radialShape',
      'layoutChild',
      'fill',
      'stroke',
      'cornerRadius',
      'text',
      'effects',
      'appearance',
      'arrowheads',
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
    expect(resolvePropertyPanelSections(targets).map(({ id }) => id)).toContain(
      'fill',
    );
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
          layout: {
            mode: 'horizontal',
            primaryAxisAlign: 'min',
            crossAxisAlign: 'min',
            paddingTop: 0,
            paddingRight: 0,
            paddingBottom: 0,
            paddingLeft: 0,
            gap: 0,
            itemReverseZIndex: false,
            widthSizing: 'fixed',
            heightSizing: 'fixed',
            wrap: false,
          },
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
      ...Object.values(PROPERTY_TARGET.children.layout),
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
