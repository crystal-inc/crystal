import { describe, it, expect } from 'vitest';
import type { NodeType } from '../../../src/nodes/types';
import {
  NODE_TYPES,
  NODE_TYPE_CONFIG,
} from '../../../src/nodes/typeConfig/typeRegistry';
import type { DirectCreationBehavior } from '../../../src/nodes/typeConfig/types';

const VIEWPORT_BOX_BEHAVIOR = {
  kind: 'viewport-box',
  click: {
    maxSize: { width: 100, height: 100 },
    anchor: 'center',
  },
  drag: { geometry: 'bounds' },
} satisfies DirectCreationBehavior;

const SECTION_VIEWPORT_BOX_BEHAVIOR = {
  kind: 'viewport-box',
  click: {
    maxSize: { width: 500, height: 500 },
    anchor: 'center',
  },
  drag: { geometry: 'bounds' },
} satisfies DirectCreationBehavior;

const LINEAR_SEGMENT_BEHAVIOR = {
  kind: 'linear-segment',
  click: {
    size: { width: 100, height: 1 },
    direction: 'horizontal',
    anchor: 'center',
  },
  drag: { geometry: 'endpoints' },
} satisfies DirectCreationBehavior;

const TEXT_BEHAVIOR = {
  kind: 'text',
  click: {
    layout: 'content-driven',
    autoResize: 'auto-both',
  },
  drag: {
    geometry: 'bounds',
    autoResize: 'fixed',
  },
} satisfies DirectCreationBehavior;

const EXPECTED_CREATION_BEHAVIOR = {
  frame: VIEWPORT_BOX_BEHAVIOR,
  group: null,
  rect: VIEWPORT_BOX_BEHAVIOR,
  ellipse: VIEWPORT_BOX_BEHAVIOR,
  polygon: VIEWPORT_BOX_BEHAVIOR,
  star: VIEWPORT_BOX_BEHAVIOR,
  text: TEXT_BEHAVIOR,
  line: LINEAR_SEGMENT_BEHAVIOR,
  arrow: LINEAR_SEGMENT_BEHAVIOR,
  image: { kind: 'asset-placement' },
  path: null,
  slice: VIEWPORT_BOX_BEHAVIOR,
  section: SECTION_VIEWPORT_BOX_BEHAVIOR,
} satisfies Record<NodeType, DirectCreationBehavior>;

describe('NODE_TYPE_CONFIG', () => {
  it('defines creation behavior exhaustively for every node type', () => {
    expect([...NODE_TYPES].sort()).toEqual(
      Object.keys(EXPECTED_CREATION_BEHAVIOR).sort(),
    );

    for (const type of NODE_TYPES) {
      expect(NODE_TYPE_CONFIG[type].creation.behavior).toEqual(
        EXPECTED_CREATION_BEHAVIOR[type],
      );
    }
  });

  it('frame accepts children', () => {
    expect(NODE_TYPE_CONFIG.frame.parenting.acceptsChildren).toBe(true);
    expect(NODE_TYPE_CONFIG.frame.parenting.rootOnly).toBe(false);
  });

  it('slice has full outline-only + root-only + no auto-layout participation', () => {
    expect(NODE_TYPE_CONFIG.slice.hitTest.outlineOnly).toBe(true);
    expect(NODE_TYPE_CONFIG.slice.parenting.rootOnly).toBe(true);
    expect(NODE_TYPE_CONFIG.slice.parenting.acceptsChildren).toBe(false);
    expect(NODE_TYPE_CONFIG.slice.geometry.primitive).toBe('none');
    expect(NODE_TYPE_CONFIG.slice.autoLayout.participates).toBe(false);
  });

  it('ellipse has ellipse geometry, defaults elsewhere', () => {
    expect(NODE_TYPE_CONFIG.ellipse.geometry.primitive).toBe('ellipse');
    expect(NODE_TYPE_CONFIG.ellipse.parenting.acceptsChildren).toBe(false);
    expect(NODE_TYPE_CONFIG.ellipse.autoLayout.participates).toBe(true);
  });

  it('text is textEditable and has no geometry primitive', () => {
    expect(NODE_TYPE_CONFIG.text.editing.textEditable).toBe(true);
    expect(NODE_TYPE_CONFIG.text.geometry.primitive).toBe('none');
  });

  it('rect, ellipse, polygon, star, frame, and slice use viewport-box creation', () => {
    for (const type of [
      'rect',
      'ellipse',
      'polygon',
      'star',
      'frame',
      'slice',
    ] as const) {
      expect(NODE_TYPE_CONFIG[type].creation.behavior).toEqual({
        kind: 'viewport-box',
        click: {
          maxSize: { width: 100, height: 100 },
          anchor: 'center',
        },
        drag: { geometry: 'bounds' },
      });
    }
  });

  it('section uses viewport-box creation with a 500x500 click maximum', () => {
    expect(NODE_TYPE_CONFIG.section.creation.behavior).toEqual({
      kind: 'viewport-box',
      click: {
        maxSize: { width: 500, height: 500 },
        anchor: 'center',
      },
      drag: { geometry: 'bounds' },
    });
  });

  it('line and arrow use horizontal linear-segment creation + polyline geometry', () => {
    for (const type of ['line', 'arrow'] as const) {
      expect(NODE_TYPE_CONFIG[type].creation.behavior).toEqual({
        kind: 'linear-segment',
        click: {
          size: { width: 100, height: 1 },
          direction: 'horizontal',
          anchor: 'center',
        },
        drag: { geometry: 'endpoints' },
      });
      expect(NODE_TYPE_CONFIG[type].geometry.primitive).toBe('polyline');
      expect(NODE_TYPE_CONFIG[type].geometry.transformWritePrecision).toBe(
        'exact',
      );
    }
  });

  it('text uses content-driven click creation and fixed bounds drag creation', () => {
    expect(NODE_TYPE_CONFIG.text.creation.behavior).toEqual({
      kind: 'text',
      click: {
        layout: 'content-driven',
        autoResize: 'auto-both',
      },
      drag: {
        geometry: 'bounds',
        autoResize: 'fixed',
      },
    });
  });

  it('image uses asset-placement creation', () => {
    expect(NODE_TYPE_CONFIG.image.creation.behavior).toEqual({
      kind: 'asset-placement',
    });
  });

  it('group and path do not support direct creation', () => {
    expect(NODE_TYPE_CONFIG.group.creation.behavior).toBeNull();
    expect(NODE_TYPE_CONFIG.path.creation.behavior).toBeNull();
  });

  it('rect inherits all defaults', () => {
    expect(NODE_TYPE_CONFIG.rect.geometry.primitive).toBe('rect');
    expect(NODE_TYPE_CONFIG.rect.geometry.transformWritePrecision).toBe(
      'rounded',
    );
    expect(NODE_TYPE_CONFIG.rect.parenting.acceptsChildren).toBe(false);
  });

  it('image uses rect geometry', () => {
    expect(NODE_TYPE_CONFIG.image.geometry.primitive).toBe('rect');
  });

  it('path uses path geometry', () => {
    expect(NODE_TYPE_CONFIG.path.geometry.primitive).toBe('path');
  });

  it('frame uses body-when-empty hover behavior', () => {
    expect(NODE_TYPE_CONFIG.frame.parenting.hoverBehavior).toBe(
      'body-when-empty',
    );
  });

  it('section uses label-only hover behavior', () => {
    expect(NODE_TYPE_CONFIG.section.parenting.hoverBehavior).toBe('label-only');
  });

  it('non-container types default to body hover behavior', () => {
    for (const type of [
      'rect',
      'ellipse',
      'text',
      'line',
      'arrow',
      'image',
      'path',
      'slice',
    ] as const) {
      expect(NODE_TYPE_CONFIG[type].parenting.hoverBehavior).toBe('body');
    }
  });

  it('group selects as a unit; frame / section are click-into containers', () => {
    expect(NODE_TYPE_CONFIG.group.parenting.selectsAsUnit).toBe(true);
    expect(NODE_TYPE_CONFIG.frame.parenting.selectsAsUnit).toBe(false);
    expect(NODE_TYPE_CONFIG.section.parenting.selectsAsUnit).toBe(false);
  });

  it('group hides its child container labels (like frame-in-frame)', () => {
    expect(NODE_TYPE_CONFIG.group.display.hidesChildContainerLabels).toBe(true);
  });
});
