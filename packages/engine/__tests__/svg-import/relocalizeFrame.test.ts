import { describe, it, expect } from 'vitest';
import { createNode } from '../../src/nodes/factory';
import { relocalizeFrame } from '../../src/svg-import/relocalizeFrame';
import type { BaseNode } from '../../src/nodes/types';

function rect(x: number, y: number, w: number, h: number): BaseNode {
  return createNode('rect', {
    transform: { x, y, width: w, height: h, rotation: 0 },
  });
}

function frame(
  x: number,
  y: number,
  w: number,
  h: number,
  children: BaseNode[] = [],
): BaseNode {
  const f = createNode('frame', {
    transform: { x, y, width: w, height: h, rotation: 0 },
  });
  (f as { _children?: BaseNode[] })._children = children;
  return f;
}

describe('relocalizeFrame', () => {
  it('no-op for a frame with no children', () => {
    const f = frame(0, 0, 0, 0);
    relocalizeFrame(f);
    expect(f.components.transform).toMatchObject({
      x: 0,
      y: 0,
      width: 0,
      height: 0,
    });
  });

  it('no-op for a non-frame node', () => {
    const r = rect(10, 20, 30, 40);
    relocalizeFrame(r);
    expect(r.components.transform).toMatchObject({
      x: 10,
      y: 20,
      width: 30,
      height: 40,
    });
  });

  it('absorbs absolute-coord children into the frame, leaves children at local origin', () => {
    // Group starts at (0,0,0,0) with a child at absolute (50, 80) sized 20×10.
    const child = rect(50, 80, 20, 10);
    const g = frame(0, 0, 0, 0, [child]);
    relocalizeFrame(g);
    expect(g.components.transform).toMatchObject({
      x: 50,
      y: 80,
      width: 20,
      height: 10,
    });
    expect(child.components.transform).toMatchObject({
      x: 0,
      y: 0,
      width: 20,
      height: 10,
    });
  });

  it('shifts the outer transform when children straddle the previous origin', () => {
    // Outer at (100, 100) with a child at LOCAL (-30, -10). The bbox starts
    // 30 left and 10 above the current origin — outer should shift by that
    // delta, child should land at local (0, 0).
    const child = rect(-30, -10, 50, 50);
    const g = frame(100, 100, 0, 0, [child]);
    relocalizeFrame(g);
    expect(g.components.transform).toMatchObject({
      x: 70,
      y: 90,
      width: 50,
      height: 50,
    });
    expect(child.components.transform).toMatchObject({ x: 0, y: 0 });
  });

  it('localizes a group containing a text-placeholder frame whose outlines were resolved late', () => {
    // Simulates the post-text-resolution state: walker emitted a group with
    // (0,0,0,0) and a text placeholder with (0,0,0,0); parseSvg then set the
    // placeholder's _children to glyph outlines in absolute coords. The
    // relocalize pass must work bottom-up so the placeholder is sized first,
    // then the outer group's bbox includes it.
    const glyph = rect(120, 200, 60, 20);
    const textPlaceholder = frame(0, 0, 0, 0, [glyph]);
    const otherChild = rect(50, 50, 40, 40);
    const g = frame(0, 0, 0, 0, [otherChild, textPlaceholder]);

    relocalizeFrame(g);

    // Outer group's bbox must enclose BOTH the other child (50..90, 50..90)
    // AND the late-resolved text glyph (120..180, 200..220).
    expect(g.components.transform).toMatchObject({
      x: 50,
      y: 50,
      width: 130, // 180 - 50
      height: 170, // 220 - 50
    });

    // Text placeholder gets its own tight bbox + shifts its glyph to local.
    expect(textPlaceholder.components.transform).toMatchObject({
      // World position of placeholder = group.x + placeholder.x = 50 + 70 = 120 ✓
      x: 70,
      y: 150,
      width: 60,
      height: 20,
    });
    expect(glyph.components.transform).toMatchObject({ x: 0, y: 0 });

    // Other child also became local-anchored.
    expect(otherChild.components.transform).toMatchObject({ x: 0, y: 0 });
  });

  it('idempotent — running twice produces the same transforms', () => {
    const child = rect(40, 60, 20, 20);
    const g = frame(0, 0, 0, 0, [child]);

    relocalizeFrame(g);
    const snapshot = JSON.stringify(g);
    relocalizeFrame(g);
    expect(JSON.stringify(g)).toBe(snapshot);
  });
});
