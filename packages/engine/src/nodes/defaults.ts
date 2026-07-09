import * as Y from 'yjs';
import type { NodeComponents, NodeType } from './types';
import { DEFAULT_TEXT_PRESET } from './presets';
import { createInitialTextDoc } from './text/createInitialTextDoc';
import { assertNever } from '../utils/assert';

/** Human-readable default names shown in the layers panel + property header. */
export const DEFAULT_NODE_NAMES: Record<NodeType, string> = {
  rect: 'Rectangle',
  ellipse: 'Ellipse',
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
    width: 1,
    opacity: 1,
    position: 'center' as const,
    visible: true,
  };
}

const DEFAULT_CORNER_RADIUS = {
  cornerRadius: 0 as number | [number, number, number, number],
};
const DEFAULT_CORNER_SMOOTHING = {
  cornerSmoothing: 0,
};

export function getNodeDefaults(type: NodeType): Partial<NodeComponents> {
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
      // cornerRadius / effects — their absence is what makes downstream
      // box-gates skip the group. A group has no body to cast a shadow / blur
      // from, so it never carries its OWN effects; a Fill / Stroke / Effects
      // edit against a selected group forwards to its paintable children (see
      // `resolveStyleTargetIds`), which is where those styles actually render.
      return {
        children: { clipContent: false, layout: null },
      };
    case 'text': {
      const preset = DEFAULT_TEXT_PRESET;

      // Hydrate a temporary Y.Doc fragment with the preset's initial paragraph.
      // SceneGraph.writeText round-trips the content into the workspace Y.Doc on
      // addNode, so the caller never needs to keep this temp doc alive.
      const tempDoc = new Y.Doc();
      const fragment = tempDoc.get('text-doc', Y.XmlFragment);
      createInitialTextDoc(preset, fragment);

      return {
        fills: { fills: [] },
        effects: { effects: [] },
        text: {
          autoResize: preset.container.autoResize,
          verticalAlign: preset.container.verticalAlign,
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
            width: 1,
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
