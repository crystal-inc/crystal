import * as Y from 'yjs';
import type { NodeComponents } from './types';
import { TEXT_PRESETS, DEFAULT_TEXT_PRESET_ID } from './presets';
import { createInitialTextDoc } from './text/createInitialTextDoc';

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

export function getNodeDefaults(type: string): Partial<NodeComponents> {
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
    case 'text': {
      const preset = TEXT_PRESETS.find(p => p.id === DEFAULT_TEXT_PRESET_ID);
      if (!preset) throw new Error(`Missing default text preset "${DEFAULT_TEXT_PRESET_ID}"`);

      // Defaults for component-bag creation use a detached Y.Doc; SceneGraph's
      // writeText will round-trip the fragment's content into the workspace's
      // Y.Doc on addNode (Task 1.8).
      const tempDoc = new Y.Doc();
      const fragment = tempDoc.get('text-doc', Y.XmlFragment);
      createInitialTextDoc(preset, fragment);

      return {
        fills: { fills: [] },
        effects: { effects: [] },
        text: {
          autoResize: preset.container.autoResize,
          verticalAlign: preset.container.verticalAlign,
          maxLines: preset.container.maxLines,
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
      return {};
  }
}

const DEFAULT_LAYOUT_CHILD = {
  sizingAlongPrimary: 'fixed' as const,
  sizingAlongCross: 'fixed' as const,
  isAbsolute: false,
};

export { DEFAULT_TRANSFORM, DEFAULT_APPEARANCE, DEFAULT_LAYOUT_CHILD };
