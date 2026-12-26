import { hasComponent } from '../guards';
import { isFragmentEmpty } from '../text/predicates';
import {
  DEFAULT_TEXT_CREATION_PROPERTIES,
  TEXT_CREATION_PROPERTY_FIELD_CONFIG,
} from '../text/textCreationProperties';
import {
  DEFAULT_FRAME_CREATION_PROPERTIES,
  FRAME_CREATION_PROPERTY_FIELD_CONFIG,
} from '../frame/frameCreationProperties';
import type { NodeType } from '../types';
import {
  defineNodeTypeWithCreationProperties,
  defineNodeTypeWithoutCreationProperties,
} from './baseDefinition';
import {
  ARROW_DEFAULTS,
  ELLIPSE_DEFAULTS,
  FRAME_DEFAULTS,
  GROUP_DEFAULTS,
  IMAGE_DEFAULTS,
  LINE_DEFAULTS,
  PATH_DEFAULTS,
  POLYGON_DEFAULTS,
  RECT_DEFAULTS,
  SECTION_DEFAULTS,
  SLICE_DEFAULTS,
  STAR_DEFAULTS,
  TEXT_DEFAULTS,
} from './defaultComponents';
import type {
  CleanupConfig,
  CreationSize,
  DirectCreationInteraction,
  NodeTypeDefinitionMap,
} from './types';

function viewportBoxCreation({
  maxSize = { width: 100, height: 100 },
  captureContainedSiblings = false,
}: {
  readonly maxSize?: CreationSize;
  readonly captureContainedSiblings?: boolean;
} = {}) {
  return {
    kind: 'viewport-box',
    click: {
      size: {
        kind: 'responsive-max',
        maxSize,
      },
      anchor: 'center',
    },
    drag: { geometry: 'bounds', captureContainedSiblings },
  } as const;
}

// A stroked segment still paints when its endpoints share one axis.
const segmentCleanup: CleanupConfig = {
  shouldRemove: ({
    components: {
      transform: { width, height },
    },
  }) => width < 0 || height < 0 || (width === 0 && height === 0),
};

function linearSegmentCreation() {
  return {
    kind: 'linear-segment',
    click: {
      size: { width: 100, height: 1 },
      direction: 'horizontal',
      anchor: 'center',
    },
    drag: { geometry: 'endpoints', captureContainedSiblings: false },
  } as const;
}

const textBoxCreation: DirectCreationInteraction = {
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
};

export const NODE_TYPE_DEFINITIONS = {
  frame: defineNodeTypeWithCreationProperties(
    FRAME_DEFAULTS,
    {
      interaction: {
        kind: 'viewport-box',
        click: {
          size: { kind: 'creation-properties' },
          anchor: 'center',
        },
        drag: { geometry: 'bounds', captureContainedSiblings: true },
      },
      propertyMemory: {
        kind: 'session-sticky',
        baseline: DEFAULT_FRAME_CREATION_PROPERTIES,
        fields: FRAME_CREATION_PROPERTY_FIELD_CONFIG,
        capture: {
          kind: 'node-snapshot',
          snapshot: (node) => ({
            width: node.components.transform.width,
            height: node.components.transform.height,
          }),
        },
      },
    },
    {
      accessibility: { role: 'group' },
      parenting: {
        acceptsChildren: true,
        unwrappable: true,
        hoverBehavior: 'body-when-empty',
        createsSelectionScope: true,
      },
      geometry: {
        snapFrameCorners: true,
        alwaysPixelSnaps: true,
        supportsPerSideStroke: true,
      },
      autoLayout: { hosts: true },
      wrapping: {
        removesDefaultFillsWhenWrappingExistingNodes: true,
      },
      selection: { prefersWholeMarqueeSelection: true },
      display: {
        containerLabelFontSizePx: 10,
        hidesChildContainerLabels: true,
      },
    },
  ),
  group: defineNodeTypeWithoutCreationProperties(GROUP_DEFAULTS, null, {
    accessibility: { role: 'group' },
    parenting: {
      acceptsChildren: true,
      unwrappable: true,
      removeWhenEmpty: true,
      constrainsChildren: false,
      passesConstraintsThrough: true,
      resizeScalesContents: true,
      boxless: true,
      autoFitsToChildren: true,
      selectsAsUnit: true,
      createsSelectionScope: true,
    },
    geometry: { primitive: 'none' },
    autoLayout: { hostConversionTarget: 'frame' },
    display: { showsContainerLabel: false, hidesChildContainerLabels: true },
  }),
  rect: defineNodeTypeWithoutCreationProperties(
    RECT_DEFAULTS,
    viewportBoxCreation(),
    { geometry: { supportsPerSideStroke: true } },
  ),
  ellipse: defineNodeTypeWithoutCreationProperties(
    ELLIPSE_DEFAULTS,
    viewportBoxCreation(),
    {
      geometry: { primitive: 'ellipse' },
    },
  ),
  polygon: defineNodeTypeWithoutCreationProperties(
    POLYGON_DEFAULTS,
    viewportBoxCreation(),
    {
      geometry: { primitive: 'radial' },
    },
  ),
  star: defineNodeTypeWithoutCreationProperties(
    STAR_DEFAULTS,
    viewportBoxCreation(),
    {
      geometry: { primitive: 'radial' },
    },
  ),
  text: defineNodeTypeWithCreationProperties(
    TEXT_DEFAULTS,
    {
      interaction: textBoxCreation,
      propertyMemory: {
        kind: 'session-sticky',
        baseline: DEFAULT_TEXT_CREATION_PROPERTIES,
        fields: TEXT_CREATION_PROPERTY_FIELD_CONFIG,
        capture: { kind: 'external' },
      },
    },
    {
      geometry: { primitive: 'none' },
      editing: { textEditable: true },
      selection: {
        capabilityVisibility: (state) =>
          state.isEditing ? { resize: false } : {},
      },
      cleanup: {
        shouldRemove: (node) =>
          hasComponent(node, 'text') &&
          isFragmentEmpty(node.components.text.doc),
      },
    },
  ),
  line: defineNodeTypeWithoutCreationProperties(
    LINE_DEFAULTS,
    linearSegmentCreation(),
    {
      cleanup: segmentCleanup,
      geometry: {
        primitive: 'polyline',
        transformWritePrecision: 'exact',
      },
    },
  ),
  arrow: defineNodeTypeWithoutCreationProperties(
    ARROW_DEFAULTS,
    linearSegmentCreation(),
    {
      cleanup: segmentCleanup,
      geometry: {
        primitive: 'polyline',
        transformWritePrecision: 'exact',
      },
    },
  ),
  image: defineNodeTypeWithoutCreationProperties(IMAGE_DEFAULTS, {
    kind: 'asset-placement',
  }),
  path: defineNodeTypeWithoutCreationProperties(PATH_DEFAULTS, null, {
    geometry: { primitive: 'path' },
  }),
  slice: defineNodeTypeWithoutCreationProperties(
    SLICE_DEFAULTS,
    viewportBoxCreation(),
    {
      hitTest: { outlineOnly: true },
      parenting: { rootOnly: true },
      geometry: { primitive: 'none' },
      exporting: { framing: 'document-region' },
      autoLayout: { participates: false },
    },
  ),
  section: defineNodeTypeWithoutCreationProperties(
    SECTION_DEFAULTS,
    viewportBoxCreation({
      maxSize: { width: 500, height: 500 },
      captureContainedSiblings: true,
    }),
    {
      accessibility: {
        role: 'group',
      },
      parenting: {
        acceptsChildren: true,
        allowedParentTypes: ['section'],
        scalesDescendants: false,
        // A section is an organizing area: resizing it never moves its content.
        constrainsChildren: false,
        clipsContent: false,
        absorbsSiblingsOnPlace: true,
        holdsFreeStandingChildren: true,
        unwrappable: true,
        // Its body selects it, like its name tag; it adds no selection scope,
        // so the content inside stays directly reachable.
        hoverBehavior: 'body',
        createsSelectionScope: false,
      },
      geometry: {
        alwaysPixelSnaps: true,
      },
      componentSystem: {
        componentable: false,
      },
      display: {
        containerLabelFontSizePx: 12,
        containerLabelStyle: 'pill',
      },
    },
  ),
} satisfies NodeTypeDefinitionMap;

export const NODE_TYPES = Object.keys(
  NODE_TYPE_DEFINITIONS,
) as readonly NodeType[];
