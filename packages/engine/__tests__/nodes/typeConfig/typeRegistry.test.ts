import { describe, it, expect } from 'vitest';
import type { NodeType } from '../../../src/nodes/types';
import {
  NODE_TYPES,
  NODE_TYPE_DEFINITIONS,
} from '../../../src/nodes/typeConfig/nodeDefinitions';
import {
  defineNodeType,
  defineNodeTypeWithoutCreationProperties,
} from '../../../src/nodes/typeConfig/baseDefinition';
import {
  RECT_DEFAULTS,
  TEXT_DEFAULTS,
} from '../../../src/nodes/typeConfig/defaultComponents';
import {
  DEFAULT_TEXT_CREATION_PROPERTIES,
  TEXT_CREATION_PROPERTY_FIELD_CONFIG,
} from '../../../src/nodes/text/textCreationProperties';
import {
  DEFAULT_FRAME_CREATION_PROPERTIES,
  FRAME_CREATION_PROPERTY_FIELD_CONFIG,
} from '../../../src/nodes/frame/frameCreationProperties';
import type {
  CreationPropertyFieldDefinitions,
  DirectCreationInteraction,
} from '../../../src/nodes/typeConfig/types';
import {
  FRAME_CREATION_PROPERTY_VIEWPORT_BOX,
  RESPONSIVE_VIEWPORT_BOX_100,
} from './creationInteractionFixtures';

interface OptionalCreationPropertiesFixture {
  readonly optionalProperty?: string;
}

function assertDefinitionTypeContracts(): void {
  // @ts-expect-error Text definitions require an explicit sticky-memory config.
  defineNodeType(TEXT_DEFAULTS);

  defineNodeTypeWithoutCreationProperties(RECT_DEFAULTS, null);

  // @ts-expect-error Text cannot use the null-memory definition helper.
  defineNodeTypeWithoutCreationProperties(TEXT_DEFAULTS, null);

  const missingOptionalDescriptor = {};
  // @ts-expect-error Optional value properties still require field descriptors.
  const exhaustiveDescriptors: CreationPropertyFieldDefinitions<OptionalCreationPropertiesFixture> =
    missingOptionalDescriptor;
  void exhaustiveDescriptors;

  const frameInteraction: DirectCreationInteraction<'frame'> =
    FRAME_CREATION_PROPERTY_VIEWPORT_BOX;
  // @ts-expect-error Rect has no size-bearing creation properties.
  const rectInteraction: DirectCreationInteraction<'rect'> =
    FRAME_CREATION_PROPERTY_VIEWPORT_BOX;
  // @ts-expect-error Text properties do not supply viewport-box width/height.
  const textInteraction: DirectCreationInteraction<'text'> =
    FRAME_CREATION_PROPERTY_VIEWPORT_BOX;
  void frameInteraction;
  void rectInteraction;
  void textInteraction;
}

void assertDefinitionTypeContracts;

const SECTION_VIEWPORT_BOX_BEHAVIOR = {
  kind: 'viewport-box',
  click: {
    size: {
      kind: 'responsive-max',
      maxSize: { width: 500, height: 500 },
    },
    anchor: 'center',
  },
  drag: { geometry: 'bounds' },
} satisfies DirectCreationInteraction;

const LINEAR_SEGMENT_BEHAVIOR = {
  kind: 'linear-segment',
  click: {
    size: { width: 100, height: 1 },
    direction: 'horizontal',
    anchor: 'center',
  },
  drag: { geometry: 'endpoints' },
} satisfies DirectCreationInteraction;

const TEXT_BEHAVIOR = {
  kind: 'text-box',
  click: {
    layout: 'content-driven',
    autoResize: 'auto-both',
  },
  drag: {
    geometry: 'bounds',
    autoResize: 'fixed',
  },
} satisfies DirectCreationInteraction;

const EXPECTED_CREATION_BEHAVIOR = {
  frame: FRAME_CREATION_PROPERTY_VIEWPORT_BOX,
  group: null,
  rect: RESPONSIVE_VIEWPORT_BOX_100,
  ellipse: RESPONSIVE_VIEWPORT_BOX_100,
  polygon: RESPONSIVE_VIEWPORT_BOX_100,
  star: RESPONSIVE_VIEWPORT_BOX_100,
  text: TEXT_BEHAVIOR,
  line: LINEAR_SEGMENT_BEHAVIOR,
  arrow: LINEAR_SEGMENT_BEHAVIOR,
  image: { kind: 'asset-placement' },
  path: null,
  slice: RESPONSIVE_VIEWPORT_BOX_100,
  section: SECTION_VIEWPORT_BOX_BEHAVIOR,
} satisfies Record<NodeType, DirectCreationInteraction>;

describe('NODE_TYPE_DEFINITIONS', () => {
  it('is the exhaustive runtime source for every node type', () => {
    expect(NODE_TYPES).toEqual(Object.keys(NODE_TYPE_DEFINITIONS));
    expect(NODE_TYPES).toEqual(Object.keys(EXPECTED_CREATION_BEHAVIOR));

    for (const type of NODE_TYPES) {
      expect(NODE_TYPE_DEFINITIONS[type].creation.interaction).toEqual(
        EXPECTED_CREATION_BEHAVIOR[type],
      );
    }
  });

  it('frame accepts children', () => {
    expect(NODE_TYPE_DEFINITIONS.frame.parenting.acceptsChildren).toBe(true);
    expect(NODE_TYPE_DEFINITIONS.frame.parenting.rootOnly).toBe(false);
  });

  it('slice has full outline-only + root-only + no auto-layout participation', () => {
    expect(NODE_TYPE_DEFINITIONS.slice.hitTest.outlineOnly).toBe(true);
    expect(NODE_TYPE_DEFINITIONS.slice.parenting.rootOnly).toBe(true);
    expect(NODE_TYPE_DEFINITIONS.slice.parenting.acceptsChildren).toBe(false);
    expect(NODE_TYPE_DEFINITIONS.slice.geometry.primitive).toBe('none');
    expect(NODE_TYPE_DEFINITIONS.slice.autoLayout.participates).toBe(false);
  });

  it('ellipse has ellipse geometry, defaults elsewhere', () => {
    expect(NODE_TYPE_DEFINITIONS.ellipse.geometry.primitive).toBe('ellipse');
    expect(NODE_TYPE_DEFINITIONS.ellipse.parenting.acceptsChildren).toBe(false);
    expect(NODE_TYPE_DEFINITIONS.ellipse.autoLayout.participates).toBe(true);
  });

  it('text is textEditable and has no geometry primitive', () => {
    expect(NODE_TYPE_DEFINITIONS.text.editing.textEditable).toBe(true);
    expect(NODE_TYPE_DEFINITIONS.text.geometry.primitive).toBe('none');
  });

  it('rect, ellipse, polygon, star, and slice use responsive viewport-box creation', () => {
    for (const type of [
      'rect',
      'ellipse',
      'polygon',
      'star',
      'slice',
    ] as const) {
      expect(NODE_TYPE_DEFINITIONS[type].creation.interaction).toEqual(
        RESPONSIVE_VIEWPORT_BOX_100,
      );
    }
  });

  it('frame uses creation properties for viewport-box click size', () => {
    expect(NODE_TYPE_DEFINITIONS.frame.creation.interaction).toEqual(
      FRAME_CREATION_PROPERTY_VIEWPORT_BOX,
    );
  });

  it('section uses viewport-box creation with a 500x500 click maximum', () => {
    expect(NODE_TYPE_DEFINITIONS.section.creation.interaction).toEqual({
      kind: 'viewport-box',
      click: {
        size: {
          kind: 'responsive-max',
          maxSize: { width: 500, height: 500 },
        },
        anchor: 'center',
      },
      drag: { geometry: 'bounds' },
    });
  });

  it('line and arrow use horizontal linear-segment creation + polyline geometry', () => {
    for (const type of ['line', 'arrow'] as const) {
      expect(NODE_TYPE_DEFINITIONS[type].creation.interaction).toEqual({
        kind: 'linear-segment',
        click: {
          size: { width: 100, height: 1 },
          direction: 'horizontal',
          anchor: 'center',
        },
        drag: { geometry: 'endpoints' },
      });
      expect(NODE_TYPE_DEFINITIONS[type].geometry.primitive).toBe('polyline');
      expect(NODE_TYPE_DEFINITIONS[type].geometry.transformWritePrecision).toBe(
        'exact',
      );
    }
  });

  it('text uses content-driven click creation and fixed bounds drag creation', () => {
    expect(NODE_TYPE_DEFINITIONS.text.creation.interaction).toEqual({
      kind: 'text-box',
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
    expect(NODE_TYPE_DEFINITIONS.image.creation.interaction).toEqual({
      kind: 'asset-placement',
    });
  });

  it('group and path do not support direct creation', () => {
    expect(NODE_TYPE_DEFINITIONS.group.creation.interaction).toBeNull();
    expect(NODE_TYPE_DEFINITIONS.path.creation.interaction).toBeNull();
  });

  it('rect inherits all defaults', () => {
    expect(NODE_TYPE_DEFINITIONS.rect.geometry.primitive).toBe('rect');
    expect(NODE_TYPE_DEFINITIONS.rect.geometry.transformWritePrecision).toBe(
      'rounded',
    );
    expect(NODE_TYPE_DEFINITIONS.rect.parenting.acceptsChildren).toBe(false);
  });

  it('image uses rect geometry', () => {
    expect(NODE_TYPE_DEFINITIONS.image.geometry.primitive).toBe('rect');
  });

  it('path uses path geometry', () => {
    expect(NODE_TYPE_DEFINITIONS.path.geometry.primitive).toBe('path');
  });

  it('frame uses body-when-empty hover behavior', () => {
    expect(NODE_TYPE_DEFINITIONS.frame.parenting.hoverBehavior).toBe(
      'body-when-empty',
    );
  });

  it('section uses label-only hover behavior', () => {
    expect(NODE_TYPE_DEFINITIONS.section.parenting.hoverBehavior).toBe(
      'label-only',
    );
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
      expect(NODE_TYPE_DEFINITIONS[type].parenting.hoverBehavior).toBe('body');
    }
  });

  it('group selects as a unit; frame / section are click-into containers', () => {
    expect(NODE_TYPE_DEFINITIONS.group.parenting.selectsAsUnit).toBe(true);
    expect(NODE_TYPE_DEFINITIONS.frame.parenting.selectsAsUnit).toBe(false);
    expect(NODE_TYPE_DEFINITIONS.section.parenting.selectsAsUnit).toBe(false);
  });

  it('group hides its child container labels (like frame-in-frame)', () => {
    expect(NODE_TYPE_DEFINITIONS.group.display.hidesChildContainerLabels).toBe(
      true,
    );
  });

  it('defines wrapping behavior independently from direct creation', () => {
    expect(
      NODE_TYPE_DEFINITIONS.frame.wrapping
        .removesDefaultFillsWhenWrappingExistingNodes,
    ).toBe(true);
    expect(
      NODE_TYPE_DEFINITIONS.section.wrapping
        .removesDefaultFillsWhenWrappingExistingNodes,
    ).toBe(false);
  });

  it('wires Text property memory to its canonical baseline and descriptors', () => {
    const propertyMemory = NODE_TYPE_DEFINITIONS.text.creation.propertyMemory;

    expect(propertyMemory.baseline).toBe(DEFAULT_TEXT_CREATION_PROPERTIES);
    expect(propertyMemory.fields).toBe(TEXT_CREATION_PROPERTY_FIELD_CONFIG);
    expect(propertyMemory.capture).toEqual({ kind: 'external' });
  });

  it('wires frame property memory to its canonical baseline and descriptors', () => {
    const propertyMemory = NODE_TYPE_DEFINITIONS.frame.creation.propertyMemory;

    expect(propertyMemory.baseline).toBe(DEFAULT_FRAME_CREATION_PROPERTIES);
    expect(propertyMemory.fields).toBe(FRAME_CREATION_PROPERTY_FIELD_CONFIG);
    expect(propertyMemory.capture.kind).toBe('node-snapshot');
  });

  it('keeps non-sticky node types without property memory', () => {
    expect(NODE_TYPE_DEFINITIONS.rect.creation.propertyMemory).toBeNull();
  });
});
