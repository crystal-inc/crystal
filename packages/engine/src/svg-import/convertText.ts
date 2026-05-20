import type { INode } from 'svgson';
import { parse as parseFont, type Font, type Path as OtPath } from 'opentype.js';
import { createNode } from '../nodes/factory';
import type { BaseNode, PathComponent, PathVertex, SubPath } from '../nodes/types';
import type { ResolvedStyle } from './styleResolver';
import { resolvePaintValue } from './convertPaint';
import { localizePath } from './localizePath';

interface TextOpts {
  fontBytes: ArrayBuffer;
  text: string;
  fontSize: number;
  x: number;
  y: number;
  textAnchor: 'start' | 'middle' | 'end';
  style: ResolvedStyle;
  /** Defs lookup so `fill="url(#g)"` on `<text>` resolves to a gradient. */
  defs: Map<string, INode>;
}

let cachedFont: Font | null = null;
let cachedFontBytes: ArrayBuffer | null = null;

function getFont(bytes: ArrayBuffer): Font {
  if (cachedFont && cachedFontBytes === bytes) return cachedFont;
  cachedFont = parseFont(bytes);
  cachedFontBytes = bytes;
  return cachedFont;
}

/** Convert an opentype.js Path to PathComponent — Q→C, M/L/Z mapping. */
function otPathToPathComponent(otPath: OtPath): PathComponent {
  const subPaths: SubPath[] = [];
  let current: PathVertex[] | null = null;
  let lastX = 0;
  let lastY = 0;

  function pushVertex(x: number, y: number, handleIn: { x: number; y: number } | null) {
    current!.push({ x, y, handleIn, handleOut: null, vertexType: 'disconnected' });
    lastX = x;
    lastY = y;
  }

  for (const cmd of otPath.commands) {
    if (cmd.type === 'M') {
      if (current && current.length > 0) subPaths.push({ vertices: current, closed: false });
      current = [];
      pushVertex(cmd.x!, cmd.y!, null);
    } else if (cmd.type === 'L') {
      if (!current) continue;
      pushVertex(cmd.x!, cmd.y!, null);
    } else if (cmd.type === 'Q') {
      if (!current) continue;
      const qcx = cmd.x1!;
      const qcy = cmd.y1!;
      const x = cmd.x!;
      const y = cmd.y!;
      const cp1x = lastX + (2 / 3) * (qcx - lastX);
      const cp1y = lastY + (2 / 3) * (qcy - lastY);
      const cp2x = x + (2 / 3) * (qcx - x);
      const cp2y = y + (2 / 3) * (qcy - y);
      if (current.length > 0) {
        current[current.length - 1]!.handleOut = { x: cp1x - lastX, y: cp1y - lastY };
      }
      pushVertex(x, y, { x: cp2x - x, y: cp2y - y });
    } else if (cmd.type === 'C') {
      if (!current) continue;
      const x = cmd.x!;
      const y = cmd.y!;
      if (current.length > 0) {
        current[current.length - 1]!.handleOut = { x: cmd.x1! - lastX, y: cmd.y1! - lastY };
      }
      pushVertex(x, y, { x: cmd.x2! - x, y: cmd.y2! - y });
    } else if (cmd.type === 'Z') {
      if (current) subPaths.push({ vertices: current, closed: true });
      current = null;
    }
  }
  if (current && current.length > 0) subPaths.push({ vertices: current, closed: false });
  return { subPaths, fillRule: 'nonzero' };
}

/**
 * Convert an SVG <text> element to one or more outlined path nodes.
 * Uses opentype.js to extract glyph outlines, then maps to engine PathComponent
 * (Q→C conversion done in our code for control over precision).
 */
export function convertText(opts: TextOpts): BaseNode[] {
  const font = getFont(opts.fontBytes);

  let anchorOffset = 0;
  if (opts.textAnchor !== 'start') {
    const advance = font.getAdvanceWidth(opts.text, opts.fontSize);
    anchorOffset = opts.textAnchor === 'middle' ? -advance / 2 : -advance;
  }

  const otPath = font.getPath(opts.text, opts.x + anchorOffset, opts.y, opts.fontSize);
  const pathComp = otPathToPathComponent(otPath);
  const { pathComp: localized, transform } = localizePath(pathComp);

  const fillPaint = resolvePaintValue(
    opts.style.fill,
    opts.style.fillOpacity * opts.style.opacity,
    opts.style.currentColor,
    opts.defs,
    { width: transform.width, height: transform.height },
  );
  return [createNode('path', {
    transform,
    path: localized,
    fills: { fills: fillPaint ? [{ paint: fillPaint, opacity: 1, visible: true, blendMode: 'normal' }] : [] },
    strokes: { strokes: [] },
  })];
}
