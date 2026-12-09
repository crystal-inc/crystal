import { uniformValue } from '@repo/shared';
import { describe, it, expect } from 'vitest';
import { parseSvg } from '../../src/svg-import';
import type { BaseNode } from '../../src/nodes/types';

function children(node: BaseNode): BaseNode[] {
  return (node as { _children?: BaseNode[] })._children ?? [];
}

describe('walker — direct nodes', () => {
  it('emits one path per path, rectangle or circle in source order', async () => {
    const { tree } =
      await parseSvg(`<svg viewBox="0 0 100 100" xmlns="http://www.w3.org/2000/svg">
      <path d="M 0 0 L 10 0 Z"/>
      <path d="M 0 0 L 5 5 Z"/>
      <rect x="0" y="0" width="10" height="10"/>
      <circle cx="50" cy="50" r="10"/>
    </svg>`);
    expect(tree.type).toBe('frame');
    const emitted = children(tree);
    expect(emitted.map(({ type }) => type)).toEqual([
      'path',
      'path',
      'path',
      'path',
    ]);
    expect(
      emitted.slice(0, 3).map(
        ({
          components: {
            transform: { x, y, width, height },
          },
        }) => [x, y, width, height],
      ),
    ).toEqual([
      [0, 0, 10, 0],
      [0, 0, 5, 5],
      [0, 0, 10, 10],
    ]);
    const circle = emitted[3]!.components.transform;
    expect(circle.x).toBeCloseTo(40, 5);
    expect(circle.y).toBeCloseTo(40, 5);
    expect(circle.width).toBeCloseTo(20, 5);
    expect(circle.height).toBeCloseTo(20, 5);
  });

  it('produces empty children for empty SVG', async () => {
    const svg = `<svg viewBox="0 0 24 24"></svg>`;
    const { tree } = await parseSvg(svg);
    expect((tree as any)._children ?? []).toHaveLength(0);
  });
});

describe('walker — geometry and projections', () => {
  it('preserves local geometry when baking a group and nested groups', async () => {
    const { tree } = await parseSvg(`<svg viewBox="0 0 100 100">
      <g transform="translate(50 50)">
        <path d="M 0 0 L 10 0"/>
      </g>
      <g transform="translate(10 0)">
        <g transform="translate(0 20)">
          <path d="M 0 0 L 5 0"/>
        </g>
      </g>
    </svg>`);
    expect(children(tree)).toHaveLength(2);
    const [group, outer] = children(tree);
    expect(group?.type).toBe('group');
    expect(group?.components.children?.clipContent).toBe(false);
    expect(group?.components.fills).toBeUndefined();
    expect(group?.components.strokes).toBeUndefined();
    expect(children(group!)).toHaveLength(1);
    const path = children(group!)[0]!;
    expect(path.type).toBe('path');
    const gt = group!.components.transform;
    const pt = path.components.transform;
    const verts = path.components.path!.subPaths[0]!.vertices;
    expect(verts.map(({ x, y }) => [gt.x + pt.x + x, gt.y + pt.y + y])).toEqual(
      [
        [50, 50],
        [60, 50],
      ],
    );

    const inner = children(outer!)[0]!;
    const nestedPath = children(inner)[0]!;
    const { x, y } = nestedPath.components.path!.subPaths[0]!.vertices[0]!;
    expect(
      outer!.components.transform.x +
        inner.components.transform.x +
        nestedPath.components.transform.x +
        x,
    ).toBe(10);
    expect(
      outer!.components.transform.y +
        inner.components.transform.y +
        nestedPath.components.transform.y +
        y,
    ).toBe(20);
  });

  it('keeps reference placement distinct from the original authoring image geometry', async () => {
    const { tree } = await parseSvg(`<svg viewBox="0 0 100 100">
      <defs><path id="p" d="M 0 0 L 10 0"/></defs>
      <use href="#p" x="50" y="50"/>
      <image x="10" y="20" width="50" height="40" href="data:image/png;base64,iVBORw0KGgo="/>
    </svg>`);
    expect(children(tree)).toHaveLength(2);
    const [path, image] = children(tree);
    expect(path?.type).toBe('path');
    const t = path!.components.transform;
    const first = path!.components.path!.subPaths[0]!.vertices[0]!;
    expect({ x: t.x + first.x, y: t.y + first.y }).toEqual({ x: 50, y: 50 });
    expect(image).toMatchObject({
      type: 'image',
      components: { transform: { x: 10, y: 20, width: 50, height: 40 } },
    });
  });
});

describe('walker — paint', () => {
  it('resolves independent explicit, inherited, referenced and filtered appearances', async () => {
    const { tree } = await parseSvg(`<svg viewBox="0 0 100 100">
      <defs>
        <linearGradient id="g"><stop offset="0" stop-color="red"/><stop offset="1" stop-color="blue"/></linearGradient>
        <filter id="f"><feGaussianBlur stdDeviation="4"/></filter>
      </defs>
      <path d="M 0 0 L 1 0 Z" fill="#ff0000"/>
      <path d="M 0 0 L 1 0" fill="none" stroke="#000" stroke-width="2"/>
      <g fill="#00ff00"><path d="M 0 0 L 1 0"/></g>
      <g fill-rule="evenodd"><path d="M 0 0 L 1 0 Z"/></g>
      <rect x="0" y="0" width="10" height="10" fill="url(#g)"/>
      <path d="M 0 0 L 10 0 Z" filter="url(#f)"/>
    </svg>`);
    expect(children(tree)).toHaveLength(6);
    const [red, noFill, greenGroup, ruleGroup, gradient, filtered] =
      children(tree);
    expect(red!.components.fills?.fills).toHaveLength(1);
    expect(red!.components.fills?.fills[0]?.paint).toMatchObject({
      type: 'solid',
      color: { r: 1 },
    });
    expect(noFill!.components.fills?.fills).toEqual([]);
    expect(noFill!.components.strokes?.strokes).toHaveLength(1);
    expect(noFill!.components.strokes?.strokes[0]?.weight).toEqual(
      uniformValue(2),
    );
    expect(
      children(greenGroup!)[0]?.components.fills?.fills[0]?.paint,
    ).toMatchObject({ type: 'solid', color: { g: 1 } });
    expect(children(ruleGroup!)[0]?.components.path?.fillRule).toBe('evenodd');
    const paint = gradient!.components.fills?.fills[0]?.paint;
    expect(paint?.type).toBe('linear-gradient');
    expect(paint?.type === 'linear-gradient' && paint.stops).toHaveLength(2);
    expect(filtered!.components.effects?.effects).toHaveLength(1);
    expect(filtered!.components.effects?.effects[0]).toMatchObject({
      type: 'blur',
      radius: 4,
    });
  });
});

describe('walker — <use> circular ref', () => {
  it('does not infinite-loop on a circular <use> reference', async () => {
    const svg = `<svg viewBox="0 0 100 100">
      <g id="A">
        <use href="#A"/>
      </g>
    </svg>`;
    // Should resolve without hanging; expect the circular use to be reported as broken
    const { skipReport } = await parseSvg(svg);
    expect(skipReport.skipped.some((s) => s.kind === 'use-broken-ref')).toBe(
      true,
    );
  });
});

describe('walker — skip report', () => {
  it('reports a broken <use> reference', async () => {
    const svg = `<svg viewBox="0 0 100 100"><use href="#missing"/></svg>`;
    const { skipReport } = await parseSvg(svg);
    expect(skipReport.skipped.some((s) => s.kind === 'use-broken-ref')).toBe(
      true,
    );
  });
});
