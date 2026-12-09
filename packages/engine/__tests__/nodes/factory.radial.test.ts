import { describe, expect, it } from 'vitest';
import { uniformValue } from '@repo/shared';
import { createNode } from '../../src/nodes/factory';
import { hasComponent } from '../../src/nodes/guards';
import { NODE_TYPE_DEFINITIONS } from '../../src/nodes/typeConfig/nodeDefinitions';
import { RESPONSIVE_VIEWPORT_BOX_100 } from './typeConfig/_creationInteractionFixtures';

const transform = { x: 0, y: 0, width: 100, height: 100, rotation: 0 };

describe('polygon and star node definitions', () => {
  it('creates both radial leaf types with distinct defaults', () => {
    const polygon = createNode('polygon', { transform });
    const star = createNode('star', { transform });

    expect(polygon.type).toBe('polygon');
    expect(polygon.components.radialShape).toEqual({ pointCount: 3 });
    expect(polygon.components.radialShape?.innerRatio).toBeUndefined();
    expect(star.type).toBe('star');
    expect(star.components.radialShape).toEqual({
      pointCount: 5,
      innerRatio: 0.382,
    });

    for (const node of [polygon, star]) {
      expect(hasComponent(node, 'radialShape')).toBe(true);
      expect(hasComponent(node, 'fills')).toBe(true);
      expect(hasComponent(node, 'strokes')).toBe(true);
      expect(hasComponent(node, 'effects')).toBe(true);
      expect(hasComponent(node, 'cornerRadius')).toBe(true);
      expect(hasComponent(node, 'cornerSmoothing')).toBe(true);
      expect(node.components.cornerRadius?.cornerRadius).toEqual(
        uniformValue(0),
      );
      expect(hasComponent(node, 'children')).toBe(false);
      expect(hasComponent(node, 'path')).toBe(false);
      expect(hasComponent(node, 'text')).toBe(false);
    }

    expect(polygon.components.fills?.fills).toHaveLength(1);
    expect(polygon.components.fills?.fills[0]?.paint.type).toBe('solid');
  });

  it('uses the radial parameter supplied at construction', () => {
    const polygon = createNode('polygon', {
      transform,
      radialShape: { pointCount: 6 },
    });
    expect(polygon.components.radialShape).toEqual({ pointCount: 6 });
  });

  it('registers both radial types as componentable viewport boxes', () => {
    for (const type of ['polygon', 'star'] as const) {
      const config = NODE_TYPE_DEFINITIONS[type];
      expect(config.geometry.primitive).toBe('radial');
      expect(config.creation.interaction).toEqual(RESPONSIVE_VIEWPORT_BOX_100);
      expect(config.componentSystem.componentable).toBe(true);
      expect(config.autoLayout.participates).toBe(true);
      expect(config.parenting.acceptsChildren).toBe(false);
      expect(config.parenting.rootOnly).toBe(false);
    }
  });
});
