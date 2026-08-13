import { describe, it, expect, beforeEach } from 'vitest';
import { createNode } from '../../src/nodes/factory';
import { setIdGenerator, uniformValue } from '@repo/shared';
import { hasComponent } from '../../src/nodes/guards';
import { NODE_TYPE_DEFINITIONS } from '../../src/nodes/typeConfig/nodeDefinitions';
import { DEFAULT_STAR_INNER_RATIO } from '../../src/geometry/radialShape';
import {
  DEFAULT_POLYGON_POINT_COUNT,
  DEFAULT_STAR_POINT_COUNT,
} from '../../src/nodes/radialShape';
import { RESPONSIVE_VIEWPORT_BOX_100 } from './typeConfig/_creationInteractionFixtures';

describe('createNode — polygon / star', () => {
  let counter = 0;
  beforeEach(() => {
    counter = 0;
    setIdGenerator(() => `test_${++counter}`);
  });

  it('polygon and star are distinct node types', () => {
    expect(
      createNode('polygon', {
        transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
      }).type,
    ).toBe('polygon');
    expect(
      createNode('star', {
        transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
      }).type,
    ).toBe('star');
  });

  it('polygon carries a radialShape with the default point count and NO innerRatio (⇒ polygon)', () => {
    const node = createNode('polygon', {
      transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
    });
    expect(hasComponent(node, 'radialShape')).toBe(true);
    if (hasComponent(node, 'radialShape')) {
      expect(node.components.radialShape.pointCount).toBe(
        DEFAULT_POLYGON_POINT_COUNT,
      );
      expect(node.components.radialShape.innerRatio).toBeUndefined();
    }
  });

  it('star carries a radialShape with the default point count and innerRatio 0.382 (⇒ star)', () => {
    const node = createNode('star', {
      transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
    });
    expect(hasComponent(node, 'radialShape')).toBe(true);
    if (hasComponent(node, 'radialShape')) {
      expect(node.components.radialShape.pointCount).toBe(
        DEFAULT_STAR_POINT_COUNT,
      );
      expect(node.components.radialShape.innerRatio).toBe(
        DEFAULT_STAR_INNER_RATIO,
      );
      expect(node.components.radialShape.innerRatio).toBe(0.382);
    }
  });

  it('both carry the canonical leaf components like rect (fills / strokes / effects / uniform cornerRadius / cornerSmoothing)', () => {
    for (const type of ['polygon', 'star'] as const) {
      const node = createNode(type, {
        transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
      });
      expect(hasComponent(node, 'fills')).toBe(true);
      expect(hasComponent(node, 'strokes')).toBe(true);
      expect(hasComponent(node, 'effects')).toBe(true);
      expect(hasComponent(node, 'cornerRadius')).toBe(true);
      expect(hasComponent(node, 'cornerSmoothing')).toBe(true);
      if (hasComponent(node, 'cornerRadius')) {
        expect(node.components.cornerRadius.cornerRadius).toEqual(
          uniformValue(0),
        );
      }
      // parametric leaf: never a container, never a path / text carrier
      expect(hasComponent(node, 'children')).toBe(false);
      expect(hasComponent(node, 'path')).toBe(false);
      expect(hasComponent(node, 'text')).toBe(false);
    }
  });

  it('polygon uses the neutral grey solid leaf fill (like rect / ellipse)', () => {
    const node = createNode('polygon', {
      transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
    });
    if (hasComponent(node, 'fills')) {
      expect(node.components.fills.fills).toHaveLength(1);
      expect(node.components.fills.fills[0]!.paint.type).toBe('solid');
    }
  });

  it('accepts a radialShape override at construction', () => {
    const node = createNode('polygon', {
      transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
      radialShape: { pointCount: 6 },
    });
    if (hasComponent(node, 'radialShape')) {
      expect(node.components.radialShape.pointCount).toBe(6);
    }
  });
});

describe('NODE_TYPE_DEFINITIONS — polygon / star', () => {
  it('use the radial geometry primitive', () => {
    expect(NODE_TYPE_DEFINITIONS.polygon.geometry.primitive).toBe('radial');
    expect(NODE_TYPE_DEFINITIONS.star.geometry.primitive).toBe('radial');
  });

  it('share viewport-box creation behavior, are componentable, auto-layout participants, and NOT containers / root-only', () => {
    for (const type of ['polygon', 'star'] as const) {
      const cfg = NODE_TYPE_DEFINITIONS[type];
      expect(cfg.creation.interaction).toEqual(RESPONSIVE_VIEWPORT_BOX_100);
      expect(cfg.componentSystem.componentable).toBe(true);
      expect(cfg.autoLayout.participates).toBe(true);
      expect(cfg.parenting.acceptsChildren).toBe(false);
      expect(cfg.parenting.rootOnly).toBe(false);
    }
  });
});
