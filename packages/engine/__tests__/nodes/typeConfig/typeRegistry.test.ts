import { describe, it, expect } from 'vitest';
import type { NodeType } from '../../../src/nodes/types';
import {
  NODE_TYPES,
  NODE_TYPE_DEFINITIONS,
} from '../../../src/nodes/typeConfig/nodeDefinitions';
import { getCreationDefinitionByType } from '../../../src/nodes/typeConfig/accessors';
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
} from './_creationInteractionFixtures';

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
  drag: { geometry: 'bounds', captureContainedSiblings: true },
} satisfies DirectCreationInteraction;

const LINEAR_SEGMENT_BEHAVIOR = {
  kind: 'linear-segment',
  click: {
    size: { width: 100, height: 1 },
    direction: 'horizontal',
    anchor: 'center',
  },
  drag: { geometry: 'endpoints', captureContainedSiblings: false },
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
    captureContainedSiblings: false,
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
      expect(getCreationDefinitionByType(type).interaction, type).toEqual(
        EXPECTED_CREATION_BEHAVIOR[type],
      );
    }
  });

  it('owns Auto Layout host conversion policy in the type registry', () => {
    expect(NODE_TYPE_DEFINITIONS.group.autoLayout.hostConversionTarget).toBe(
      'frame',
    );
    expect(
      NODE_TYPE_DEFINITIONS.frame.autoLayout.hostConversionTarget,
    ).toBeNull();
  });

  it('slice has full outline-only + root-only + no auto-layout participation', () => {
    expect(NODE_TYPE_DEFINITIONS.slice.hitTest.outlineOnly).toBe(true);
    expect(NODE_TYPE_DEFINITIONS.slice.parenting.rootOnly).toBe(true);
    expect(NODE_TYPE_DEFINITIONS.slice.parenting.acceptsChildren).toBe(false);
    expect(NODE_TYPE_DEFINITIONS.slice.geometry.primitive).toBe('none');
    expect(NODE_TYPE_DEFINITIONS.slice.autoLayout.participates).toBe(false);
  });

  it('assigns the geometry and precision of native shape families', () => {
    const { rect, ellipse, text, line, arrow, image, path } =
      NODE_TYPE_DEFINITIONS;
    expect(rect.geometry).toMatchObject({
      primitive: 'rect',
      transformWritePrecision: 'rounded',
    });
    expect(rect.parenting.acceptsChildren).toBe(false);
    expect(ellipse.geometry.primitive).toBe('ellipse');
    expect(ellipse.parenting.acceptsChildren).toBe(false);
    expect(ellipse.autoLayout.participates).toBe(true);
    expect(text.editing.textEditable).toBe(true);
    expect(text.geometry.primitive).toBe('none');
    expect(line.geometry).toMatchObject({
      primitive: 'polyline',
      transformWritePrecision: 'exact',
    });
    expect(arrow.geometry).toMatchObject({
      primitive: 'polyline',
      transformWritePrecision: 'exact',
    });
    expect(image.geometry.primitive).toBe('rect');
    expect(path.geometry.primitive).toBe('path');
  });

  it('group hides its child container labels (like frame-in-frame)', () => {
    expect(NODE_TYPE_DEFINITIONS.group.display.hidesChildContainerLabels).toBe(
      true,
    );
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
