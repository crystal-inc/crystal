import { cloneCanonicalJson, uniformValue } from '@repo/shared';
import * as Y from 'yjs';
import { DEFAULT_STAR_INNER_RATIO } from '../../geometry/radialShape';
import type { NodeComponents } from '../types';
import {
  DEFAULT_POLYGON_POINT_COUNT,
  DEFAULT_STAR_POINT_COUNT,
} from '../radialShape';
import { DEFAULT_TEXT_PRESET } from '../presets';
import { createInitialTextDoc } from '../text/createInitialTextDoc';
import {
  createDefaultShapeFill,
  createDefaultEndpoints,
} from '../shapeDefaults';
import type {
  NodeCreationContentByType,
  NodeCreationContentDefinition,
  NodeDefaultsContext,
  NodeDefaultsDefinition,
  NodeTypeWithCreationContent,
  NodeTypeWithoutCreationContent,
} from './creationPropertyTypes';

type OptionalComponents = Partial<
  Omit<NodeComponents, 'transform' | 'appearance'>
>;

const NO_CREATION_CONTENT = { kind: 'none' } as const;

function defineNodeDefaultsWithoutCreationContent<
  Type extends NodeTypeWithoutCreationContent,
>(
  definition: Omit<NodeDefaultsDefinition<Type>, 'creationContent'>,
): NodeDefaultsDefinition<Type> {
  return {
    ...definition,
    creationContent: NO_CREATION_CONTENT,
  };
}

function defineNodeDefaultsWithCreationContent<
  Type extends NodeTypeWithCreationContent,
>(
  creationContent: NodeCreationContentDefinition<Type>,
  definition: Omit<NodeDefaultsDefinition<Type>, 'creationContent'>,
): NodeDefaultsDefinition<Type> {
  return {
    ...definition,
    creationContent,
  };
}

function parseTextCreationContent(
  value: unknown,
): NodeCreationContentByType['text'] | undefined {
  if (value === undefined) return undefined;
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new Error('Text creation content must be an object');
  }
  if (!Object.prototype.hasOwnProperty.call(value, 'textContent')) return {};
  const textContent = Reflect.get(value, 'textContent');
  if (textContent !== undefined && typeof textContent !== 'string') {
    throw new Error('Text creation content.textContent must be a string');
  }
  return textContent === undefined ? {} : { textContent };
}

function makeFill(color: { r: number; g: number; b: number; a: number }) {
  return {
    paint: { type: 'solid' as const, color },
    opacity: 1,
    visible: true,
  };
}

function makeWhiteFill() {
  return makeFill({ r: 1, g: 1, b: 1, a: 1 });
}

function makeStandardStroke() {
  return {
    paint: { type: 'solid' as const, color: { r: 0, g: 0, b: 0, a: 1 } },
    weight: uniformValue(1),
    opacity: 1,
    position: 'center' as const,
    visible: true,
  };
}

function makeEmptyEffects() {
  return { effects: [] };
}

function makeEmptyStrokes() {
  return { strokes: [] };
}

function makeZeroCornerRadius() {
  return { cornerRadius: uniformValue(0) };
}

function makeZeroCornerSmoothing() {
  return { cornerSmoothing: 0 };
}

function makeShapeComponents(): OptionalComponents {
  return {
    fills: { fills: [createDefaultShapeFill()] },
    strokes: makeEmptyStrokes(),
    cornerRadius: makeZeroCornerRadius(),
    cornerSmoothing: makeZeroCornerSmoothing(),
    effects: makeEmptyEffects(),
  };
}

export const RECT_DEFAULTS = defineNodeDefaultsWithoutCreationContent<'rect'>({
  name: 'Rectangle',
  createComponents: () => makeShapeComponents(),
});

export const ELLIPSE_DEFAULTS =
  defineNodeDefaultsWithoutCreationContent<'ellipse'>({
    name: 'Ellipse',
    createComponents: () => ({
      fills: { fills: [createDefaultShapeFill()] },
      strokes: makeEmptyStrokes(),
      effects: makeEmptyEffects(),
    }),
  });

export const POLYGON_DEFAULTS =
  defineNodeDefaultsWithoutCreationContent<'polygon'>({
    name: 'Polygon',
    createComponents: () => ({
      ...makeShapeComponents(),
      radialShape: { pointCount: DEFAULT_POLYGON_POINT_COUNT },
    }),
  });

export const STAR_DEFAULTS = defineNodeDefaultsWithoutCreationContent<'star'>({
  name: 'Star',
  createComponents: () => ({
    ...makeShapeComponents(),
    radialShape: {
      pointCount: DEFAULT_STAR_POINT_COUNT,
      innerRatio: DEFAULT_STAR_INNER_RATIO,
    },
  }),
});

export const FRAME_DEFAULTS = defineNodeDefaultsWithoutCreationContent<'frame'>(
  {
    name: 'Frame',
    createComponents: () => ({
      fills: { fills: [makeWhiteFill()] },
      strokes: makeEmptyStrokes(),
      cornerRadius: makeZeroCornerRadius(),
      cornerSmoothing: makeZeroCornerSmoothing(),
      children: { clipContent: true },
      effects: makeEmptyEffects(),
    }),
  },
);

export const GROUP_DEFAULTS = defineNodeDefaultsWithoutCreationContent<'group'>(
  {
    name: 'Group',
    createComponents: () => ({
      children: { clipContent: false },
      effects: makeEmptyEffects(),
    }),
  },
);

export const TEXT_DEFAULTS = defineNodeDefaultsWithCreationContent<'text'>(
  {
    kind: 'supported',
    parse: parseTextCreationContent,
  },
  {
    name: 'Text',
    createComponents: ({ creationProperties, content }) => {
      const preset = DEFAULT_TEXT_PRESET;
      const tempDoc = new Y.Doc();
      const fragment = tempDoc.get('text-doc', Y.XmlFragment);
      createInitialTextDoc(
        preset,
        fragment,
        creationProperties,
        content?.textContent,
      );

      return {
        fills: { fills: cloneCanonicalJson(preset.fills) },
        effects: makeEmptyEffects(),
        text: {
          autoResize: preset.container.autoResize,
          verticalAlign: creationProperties.verticalAlignment,
          textTruncation: preset.container.textTruncation,
          maxLines: preset.container.maxLines,
          leadingTrim: preset.container.leadingTrim,
          hangingPunctuation: preset.container.hangingPunctuation,
          hangingList: preset.container.hangingList,
          doc: fragment,
        },
      };
    },
  },
);

function createLinearComponents(
  transform: NodeDefaultsContext<'line'>['transform'],
): OptionalComponents {
  return {
    strokes: { strokes: [makeStandardStroke()] },
    effects: makeEmptyEffects(),
    endpoints: createDefaultEndpoints(),
    points: {
      points: [
        [0, transform.height / 2],
        [transform.width, transform.height / 2],
      ],
    },
  };
}

export const LINE_DEFAULTS = defineNodeDefaultsWithoutCreationContent<'line'>({
  name: 'Line',
  createComponents: ({ transform }) => createLinearComponents(transform),
});

export const ARROW_DEFAULTS = defineNodeDefaultsWithoutCreationContent<'arrow'>(
  {
    name: 'Arrow',
    createComponents: ({ transform }) => ({
      ...createLinearComponents(transform),
      endpoints: { start: 'none', end: 'arrow' },
    }),
  },
);

export const IMAGE_DEFAULTS = defineNodeDefaultsWithoutCreationContent<'image'>(
  {
    name: 'Image',
    createComponents: () => ({
      fills: { fills: [] },
      strokes: makeEmptyStrokes(),
      cornerRadius: makeZeroCornerRadius(),
      cornerSmoothing: makeZeroCornerSmoothing(),
      image: { src: '', fit: 'fill' },
      effects: makeEmptyEffects(),
    }),
  },
);

export const PATH_DEFAULTS = defineNodeDefaultsWithoutCreationContent<'path'>({
  name: 'Path',
  createComponents: () => ({
    fills: { fills: [] },
    strokes: { strokes: [makeStandardStroke()] },
    path: { subPaths: [], fillRule: 'nonzero' },
    effects: makeEmptyEffects(),
  }),
});

export const SLICE_DEFAULTS = defineNodeDefaultsWithoutCreationContent<'slice'>(
  {
    name: 'Slice',
    createComponents: () => ({}),
  },
);

export const SECTION_DEFAULTS =
  defineNodeDefaultsWithoutCreationContent<'section'>({
    name: 'Section',
    createComponents: () => ({
      fills: {
        fills: [makeFill({ r: 0.667, g: 0.667, b: 0.667, a: 1 })],
      },
      strokes: {
        strokes: [
          {
            paint: {
              type: 'solid',
              color: { r: 1, g: 1, b: 1, a: 1 },
            },
            weight: uniformValue(1),
            opacity: 0.1,
            position: 'inside',
            visible: true,
          },
        ],
      },
      children: { clipContent: false },
    }),
  });
