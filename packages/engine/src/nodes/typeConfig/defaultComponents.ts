import { uniformValue } from '@repo/shared';
import * as Y from 'yjs';
import { DEFAULT_STAR_INNER_RATIO } from '../../geometry/radialShape';
import type { NodeComponents } from '../types';
import {
  DEFAULT_POLYGON_POINT_COUNT,
  DEFAULT_STAR_POINT_COUNT,
} from '../radialShape';
import { DEFAULT_TEXT_PRESET } from '../presets';
import { createInitialTextDoc } from '../text/createInitialTextDoc';
import type {
  NodeDefaultsContext,
  NodeDefaultsDefinition,
} from './creationPropertyTypes';

type OptionalComponents = Partial<
  Omit<NodeComponents, 'transform' | 'appearance'>
>;

function makeFill(color: { r: number; g: number; b: number; a: number }) {
  return { paint: { type: 'solid' as const, color }, opacity: 1, visible: true };
}

function makeGrayFill() {
  return makeFill({ r: 0.851, g: 0.851, b: 0.851, a: 1 });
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
    fills: { fills: [makeGrayFill()] },
    strokes: makeEmptyStrokes(),
    cornerRadius: makeZeroCornerRadius(),
    cornerSmoothing: makeZeroCornerSmoothing(),
    effects: makeEmptyEffects(),
  };
}

export const RECT_DEFAULTS: NodeDefaultsDefinition<'rect'> = {
  name: 'Rectangle',
  createComponents: () => makeShapeComponents(),
};

export const ELLIPSE_DEFAULTS: NodeDefaultsDefinition<'ellipse'> = {
  name: 'Ellipse',
  createComponents: () => ({
    fills: { fills: [makeGrayFill()] },
    strokes: makeEmptyStrokes(),
    effects: makeEmptyEffects(),
  }),
};

export const POLYGON_DEFAULTS: NodeDefaultsDefinition<'polygon'> = {
  name: 'Polygon',
  createComponents: () => ({
    ...makeShapeComponents(),
    radialShape: { pointCount: DEFAULT_POLYGON_POINT_COUNT },
  }),
};

export const STAR_DEFAULTS: NodeDefaultsDefinition<'star'> = {
  name: 'Star',
  createComponents: () => ({
    ...makeShapeComponents(),
    radialShape: {
      pointCount: DEFAULT_STAR_POINT_COUNT,
      innerRatio: DEFAULT_STAR_INNER_RATIO,
    },
  }),
};

export const FRAME_DEFAULTS: NodeDefaultsDefinition<'frame'> = {
  name: 'Frame',
  createComponents: () => ({
    fills: { fills: [makeWhiteFill()] },
    strokes: makeEmptyStrokes(),
    cornerRadius: makeZeroCornerRadius(),
    cornerSmoothing: makeZeroCornerSmoothing(),
    children: { clipContent: true, layout: null },
    effects: makeEmptyEffects(),
  }),
};

export const GROUP_DEFAULTS: NodeDefaultsDefinition<'group'> = {
  name: 'Group',
  createComponents: () => ({
    children: { clipContent: false, layout: null },
    effects: makeEmptyEffects(),
  }),
};

export const TEXT_DEFAULTS: NodeDefaultsDefinition<'text'> = {
  name: 'Text',
  createComponents: ({ creationProperties, content }) => {
    const preset = DEFAULT_TEXT_PRESET;
    const tempDoc = new Y.Doc();
    const fragment = tempDoc.get('text-doc', Y.XmlFragment);
    createInitialTextDoc(
      preset,
      fragment,
      creationProperties,
      content.textContent,
    );

    return {
      fills: { fills: [] },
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
};

function createLinearComponents(
  transform: NodeDefaultsContext<'line'>['transform'],
): OptionalComponents {
  return {
    strokes: { strokes: [makeStandardStroke()] },
    effects: makeEmptyEffects(),
    points: {
      points: [
        [0, transform.height / 2],
        [transform.width, transform.height / 2],
      ],
    },
  };
}

export const LINE_DEFAULTS: NodeDefaultsDefinition<'line'> = {
  name: 'Line',
  createComponents: ({ transform }) => createLinearComponents(transform),
};

export const ARROW_DEFAULTS: NodeDefaultsDefinition<'arrow'> = {
  name: 'Arrow',
  createComponents: ({ transform }) => ({
    ...createLinearComponents(transform),
    arrowheads: { startArrowhead: 'none', endArrowhead: 'arrow' },
  }),
};

export const IMAGE_DEFAULTS: NodeDefaultsDefinition<'image'> = {
  name: 'Image',
  createComponents: () => ({
    fills: { fills: [] },
    strokes: makeEmptyStrokes(),
    cornerRadius: makeZeroCornerRadius(),
    cornerSmoothing: makeZeroCornerSmoothing(),
    image: { src: '', fit: 'fill' },
    effects: makeEmptyEffects(),
  }),
};

export const PATH_DEFAULTS: NodeDefaultsDefinition<'path'> = {
  name: 'Path',
  createComponents: () => ({
    fills: { fills: [] },
    strokes: { strokes: [makeStandardStroke()] },
    path: { subPaths: [], fillRule: 'nonzero' },
    effects: makeEmptyEffects(),
  }),
};

export const SLICE_DEFAULTS: NodeDefaultsDefinition<'slice'> = {
  name: 'Slice',
  createComponents: () => ({}),
};

export const SECTION_DEFAULTS: NodeDefaultsDefinition<'section'> = {
  name: 'Section',
  createComponents: () => ({
    fills: {
      fills: [
        makeFill({ r: 0.667, g: 0.667, b: 0.667, a: 1 }),
      ],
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
    children: { clipContent: false, layout: null },
  }),
};
