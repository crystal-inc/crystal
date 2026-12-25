// A design and a program that shows it just as it is, agreed on: what is left to
// say after a change is about the change.

import { bindDesign } from '../src/connect';
import type { Contract } from '../src/contract';
import type { Derivation } from '../src/derive';
import { designTree } from '../src/designTree';
import type { Frame, FrameNode } from '../src/frame';

function shownAs(text: string): Frame {
  return {
    boundary: 'test',
    viewport: { w: 800, h: 500 },
    nodes: designTree(text).layers.map((l) => {
      const isText = l.text !== undefined;
      const paint = Object.entries({
        [isText ? 'color' : 'fill']: l.fill,
        radius: l.radius,
        fontSize: l.fontSize,
        fontWeight: l.fontWeight,
      }).filter(([, v]) => v !== undefined);
      return {
        key: l.id,
        parent: l.parent,
        role: 'div',
        box: { x: l.x, y: l.y, w: l.w, h: l.h },
        paint: Object.fromEntries(paint) as FrameNode['paint'],
        ...(isText ? { text: l.text } : {}),
      };
    }),
  };
}
export function agreedOn(design: string): { frame: Frame; contract: Contract } {
  const frame = shownAs(design);
  const code = {
    root: { id: 'x', frameKey: 'x', tag: 'Frame', children: [] },
    bindings: [],
    lines: {},
    unstable: [],
  } as unknown as Derivation;
  return {
    frame,
    contract: bindDesign(designTree(design), code, frame, frame.viewport, null),
  };
}
