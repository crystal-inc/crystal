import { uniformValue } from '@repo/shared';
import * as Y from 'yjs';
import type { NodeComponents, NodeType } from './types';
import { DEFAULT_TEXT_PRESET } from './presets';
import { createInitialTextDoc } from './text/createInitialTextDoc';
import {
  DEFAULT_POLYGON_POINT_COUNT,
  DEFAULT_STAR_POINT_COUNT,
} from './radialShape';
import { DEFAULT_STAR_INNER_RATIO } from '../geometry/radialShape';
import { assertNever } from '../utils/assert';
import type { TextCreationDefaults } from './text/textCreationDefaults';


/** Human-readable default names shown in the layers panel + property header. */
export const DEFAULT_NODE_NAMES: Record<NodeType, string> = {
  rect: 'Rectangle',
  ellipse: 'Ellipse',
  polygon: 'Polygon',
  star: 'Star',
  frame: 'Frame',
  group: 'Group',
  text: 'Text',
  line: 'Line',
  arrow: 'Arrow',
  image: 'Image',
  path: 'Path',
  slice: 'Slice',
  section: 'Section',
};

const DEFAULT_TRANSFORM = {
  x: 0,
  y: 0,
  width: 100,
  height: 100,
  rotation: 0,
};
const DEFAULT_APPEARANCE = {
  opacity: 1,
  visible: true,
  locked: false,
  blendMode: 'normal' as const,
};

function makeFill(color: { r: number; g: number; b: number; a: number }) {
  return { paint: { type: 'solid' as const, color }, opacity: 1, visible: true };
}

function makeStrokeLine() {
  return {
    paint: { type: 'solid' as const, color: { r: 0, g: 0, b: 0, a: 1 } },
    weight: uniformValue(1),
    opacity: 1,
    position: 'center' as const,
    visible: true,
  };
}

const DEFAULT_CORNER_RADIUS = {
  cornerRadius: uniformValue(0),
};
const DEFAULT_CORNER_SMOOTHING = {
  cornerSmoothing: 0,
};

export interface NodeDefaultsOptions {
  textCreationDefaults?: TextCreationDefaults;
  textContent?: string;
}

export function getNodeDefaults(
  type: NodeType,
  options: NodeDefaultsOptions = {},
): Partial<NodeComponents> {
  switch (type) {
    case 'rect':
      return {
        fills: { fills: [makeFill({ r: 0.851, g: 0.851, b: 0.851, a: 1 })] },
        strokes: { strokes: [] },
        cornerRadius: DEFAULT_CORNER_RADIUS,
        cornerSmoothing: DEFAULT_CORNER_SMOOTHING,
        effects: { effects: [] },
      };
    case 'ellipse':
      return {
        fills: { fills: [makeFill({ r: 0.851, g: 0.851, b: 0.851, a: 1 })] },
        strokes: { strokes: [] },
        effects: { effects: [] },
      };
    case 'polygon':
      // Parametric n-gon: same canonical leaf paint as rect, plus radialShape.
      // No innerRatio ⇒ polygon. Contour is derived, never stored.
      return {
        fills: { fills: [makeFill({ r: 0.851, g: 0.851, b: 0.851, a: 1 })] },
        strokes: { strokes: [] },
        cornerRadius: DEFAULT_CORNER_RADIUS,
        cornerSmoothing: DEFAULT_CORNER_SMOOTHING,
        effects: { effects: [] },
        radialShape: { pointCount: DEFAULT_POLYGON_POINT_COUNT },
      };
    case 'star':
      // Parametric star: radialShape carries innerRatio (⇒ star). Top-facing
      // orientation is handled by the kernel; default ratio is 0.382.
      return {
        fills: { fills: [makeFill({ r: 0.851, g: 0.851, b: 0.851, a: 1 })] },
        strokes: { strokes: [] },
        cornerRadius: DEFAULT_CORNER_RADIUS,
        cornerSmoothing: DEFAULT_CORNER_SMOOTHING,
        effects: { effects: [] },
        radialShape: {
          pointCount: DEFAULT_STAR_POINT_COUNT,
          innerRatio: DEFAULT_STAR_INNER_RATIO,
        },
      };
    case 'frame':
      return {
        fills: { fills: [makeFill({ r: 1, g: 1, b: 1, a: 1 })] },
        strokes: { strokes: [] },
        cornerRadius: DEFAULT_CORNER_RADIUS,
        cornerSmoothing: DEFAULT_CORNER_SMOOTHING,
        children: { clipContent: true, layout: null },
        effects: { effects: [] },
      };
    case 'group':
      // Box-less container: the `children` bag is the container discriminator
      // (never clips — a group has no box). Deliberately NO fills / strokes /
      // cornerRadius — their absence is what makes downstream box gates skip
      // the group. Effects are group-owned subtree compositing properties,
      // alongside opacity and blend mode.
      return {
        children: { clipContent: false, layout: null },
        effects: { effects: [] },
      };
    case 'text': {
      const preset = DEFAULT_TEXT_PRESET;

      // Hydrate a temporary Y.Doc fragment with the preset's initial paragraph.
      // SceneGraph.writeText round-trips the content into the workspace Y.Doc on
      // addNode, so the caller never needs to keep this temp doc alive.
      const tempDoc = new Y.Doc();
      const fragment = tempDoc.get('text-doc', Y.XmlFragment);
      createInitialTextDoc(
        preset,
        fragment,
        options.textCreationDefaults,
        options.textContent,
      );

      return {
        fills: { fills: [] },
        effects: { effects: [] },
        text: {
          autoResize: preset.container.autoResize,
          verticalAlign:
            options.textCreationDefaults?.verticalAlignment ??
            preset.container.verticalAlign,
          textTruncation: preset.container.textTruncation,
          maxLines: preset.container.maxLines,
          leadingTrim: preset.container.leadingTrim,
          hangingPunctuation: preset.container.hangingPunctuation,
          hangingList: preset.container.hangingList,
          doc: fragment,
        },
      };
    }
    case 'line':
      return {
        strokes: { strokes: [makeStrokeLine()] },
        effects: { effects: [] },
        points: { points: [[0, 0], [100, 0]] },
      };
    case 'arrow':
      return {
        strokes: { strokes: [makeStrokeLine()] },
        effects: { effects: [] },
        points: { points: [[0, 0], [100, 0]] },
        arrowheads: { startArrowhead: 'none', endArrowhead: 'arrow' },
      };
    case 'path':
      return {
        fills: { fills: [] },
        strokes: { strokes: [makeStrokeLine()] },
        path: { subPaths: [], fillRule: 'nonzero' as const },
        effects: { effects: [] },
      };
    case 'image':
      return {
        fills: { fills: [] },
        strokes: { strokes: [] },
        cornerRadius: DEFAULT_CORNER_RADIUS,
        cornerSmoothing: DEFAULT_CORNER_SMOOTHING,
        image: { src: '', fit: 'fill' },
        effects: { effects: [] },
      };
    case 'slice':
      return {};
    case 'section':
      return {
        fills: {
          fills: [{
            paint: { type: 'solid', color: { r: 0.667, g: 0.667, b: 0.667, a: 1 } },
            opacity: 1,
            visible: true,
          }],
        },
        strokes: {
          strokes: [{
            paint: { type: 'solid', color: { r: 1, g: 1, b: 1, a: 1 } },
            weight: uniformValue(1),
            opacity: 0.1,
            position: 'inside',
            visible: true,
          }],
        },
        children: { clipContent: false, layout: null },
      };
    default:
      // Exhaustiveness guard: adding a `NodeType` without a case above fails
      // the build here (the operand is no longer `never`), forcing the new
      // type to declare its defaults before it can compile.
      return assertNever(type);
  }
}

const DEFAULT_LAYOUT_CHILD = {
  sizingAlongPrimary: 'fixed' as const,
  sizingAlongCross: 'fixed' as const,
  isAbsolute: false,
};

export { DEFAULT_TRANSFORM, DEFAULT_APPEARANCE, DEFAULT_LAYOUT_CHILD };
