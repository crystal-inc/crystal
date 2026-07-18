import { describe, it, expect } from 'vitest';
import { uniformStrokeWeight } from '@repo/paint';
import { parseSvg } from '../../src/svg-import';

describe('walker — paths', () => {
  it('emits one child path node per <path>', async () => {
    const svg = `<svg viewBox="0 0 24 24" xmlns="http://www.w3.org/2000/svg">
      <path d="M 0 0 L 10 0 Z" />
      <path d="M 0 0 L 5 5 Z" />
    </svg>`;
    const { tree } = await parseSvg(svg);
    expect(tree.type).toBe('frame');
    expect((tree as any)._children).toHaveLength(2);
    expect((tree as any)._children[0].type).toBe('path');
  });

  it('produces empty children for empty SVG', async () => {
    const svg = `<svg viewBox="0 0 24 24"></svg>`;
    const { tree } = await parseSvg(svg);
    expect((tree as any)._children ?? []).toHaveLength(0);
  });
});

describe('walker — primitives', () => {
  it('emits a path node for <rect>', async () => {
    const svg = `<svg viewBox="0 0 100 100"><rect x="0" y="0" width="10" height="10"/></svg>`;
    const { tree } = await parseSvg(svg);
    const children = (tree as any)._children;
    expect(children).toHaveLength(1);
    expect(children[0].type).toBe('path');
  });

  it('emits a path node for <circle>', async () => {
    const svg = `<svg viewBox="0 0 100 100"><circle cx="50" cy="50" r="10"/></svg>`;
    const { tree } = await parseSvg(svg);
    expect((tree as any)._children).toHaveLength(1);
  });
});

describe('walker — groups', () => {
  it('<g transform> bakes into descendant geometry', async () => {
    const svg = `<svg viewBox="0 0 100 100">
      <g transform="translate(50 50)">
        <path d="M 0 0 L 10 0" />
      </g>
    </svg>`;
    const { tree } = await parseSvg(svg);
    const children = (tree as any)._children;
    expect(children).toHaveLength(1);
    const groupFrame = children[0];
    expect(groupFrame.type).toBe('group');
    // A group is a box-less container: children bag present, no fills/strokes.
    expect(groupFrame.components.children.clipContent).toBe(false);
    expect(groupFrame.components.fills).toBeUndefined();
    expect(groupFrame.components.strokes).toBeUndefined();
    expect((groupFrame as any)._children).toHaveLength(1);
    const path = (groupFrame as any)._children[0];
    expect(path.type).toBe('path');
    // World position is the sum across the hierarchy: groupFrame → path →
    // vertex. Each level's transform is local to its parent.
    const gt = groupFrame.components.transform;
    const pt = path.components.transform;
    const verts = path.components.path.subPaths[0].vertices;
    expect(gt.x + pt.x + verts[0].x).toBe(50);
    expect(gt.y + pt.y + verts[0].y).toBe(50);
    expect(gt.x + pt.x + verts[1].x).toBe(60);
    expect(gt.y + pt.y + verts[1].y).toBe(50);
  });

  it('nested groups compose transforms', async () => {
    const svg = `<svg viewBox="0 0 100 100">
      <g transform="translate(10 0)">
        <g transform="translate(0 20)">
          <path d="M 0 0 L 5 0" />
        </g>
      </g>
    </svg>`;
    const { tree } = await parseSvg(svg);
    const outer = (tree as any)._children[0];
    const inner = (outer as any)._children[0];
    const path = (inner as any)._children[0];
    const verts = path.components.path.subPaths[0].vertices;
    // World position = outer.transform + inner.transform + path.transform + vertex.
    const wx = outer.components.transform.x + inner.components.transform.x
      + path.components.transform.x + verts[0].x;
    const wy = outer.components.transform.y + inner.components.transform.y
      + path.components.transform.y + verts[0].y;
    expect(wx).toBe(10);
    expect(wy).toBe(20);
  });
});

describe('walker — paint', () => {
  it('applies fill="#ff0000" to a path', async () => {
    const svg = `<svg viewBox="0 0 10 10"><path d="M 0 0 L 1 0 Z" fill="#ff0000"/></svg>`;
    const { tree } = await parseSvg(svg);
    const path = (tree as any)._children[0];
    expect(path.components.fills.fills).toHaveLength(1);
    expect(path.components.fills.fills[0].paint.color.r).toBeCloseTo(1, 2);
  });

  it('fill="none" → no fill', async () => {
    const svg = `<svg viewBox="0 0 10 10"><path d="M 0 0 L 1 0" fill="none" stroke="#000" stroke-width="2"/></svg>`;
    const { tree } = await parseSvg(svg);
    const path = (tree as any)._children[0];
    expect(path.components.fills.fills).toHaveLength(0);
    expect(path.components.strokes.strokes).toHaveLength(1);
    expect(path.components.strokes.strokes[0].weight).toEqual(uniformStrokeWeight(2));
  });

  it('inherits fill from <g>', async () => {
    const svg = `<svg viewBox="0 0 10 10"><g fill="#00ff00"><path d="M 0 0 L 1 0"/></g></svg>`;
    const { tree } = await parseSvg(svg);
    const group = (tree as any)._children[0];
    const path = (group as any)._children[0];
    expect(path.components.fills.fills[0].paint.color.g).toBeCloseTo(1, 2);
  });
});

describe('walker — gradients', () => {
  it('resolves fill="url(#grad)" to a linear gradient', async () => {
    const svg = `<svg viewBox="0 0 10 10">
      <defs>
        <linearGradient id="g"><stop offset="0" stop-color="red"/><stop offset="1" stop-color="blue"/></linearGradient>
      </defs>
      <rect x="0" y="0" width="10" height="10" fill="url(#g)"/>
    </svg>`;
    const { tree } = await parseSvg(svg);
    const path = (tree as any)._children[0];
    expect(path.components.fills.fills[0].paint.type).toBe('linear-gradient');
    expect(path.components.fills.fills[0].paint.stops).toHaveLength(2);
  });
});

describe('walker — <use>', () => {
  it('inlines a <use href="#id"> reference', async () => {
    const svg = `<svg viewBox="0 0 100 100">
      <defs>
        <path id="p" d="M 0 0 L 10 0"/>
      </defs>
      <use href="#p" x="50" y="50"/>
    </svg>`;
    const { tree } = await parseSvg(svg);
    const path = (tree as any)._children[0];
    expect(path.type).toBe('path');
    // After localization, the path's transform places the geometry — vertex
    // (50, 50) world becomes transform=(50, 50) + vertex=(0, 0) local.
    const t = path.components.transform;
    const verts = path.components.path.subPaths[0].vertices;
    expect(t.x + verts[0].x).toBe(50);
    expect(t.y + verts[0].y).toBe(50);
  });
});

describe('walker — <image>', () => {
  it('converts <image> to an image node', async () => {
    const svg = `<svg viewBox="0 0 100 100"><image x="10" y="20" width="50" height="40" href="data:image/png;base64,iVBORw0KGgo="/></svg>`;
    const { tree } = await parseSvg(svg);
    const img = (tree as any)._children[0];
    expect(img.type).toBe('image');
    expect(img.components.transform.x).toBe(10);
    expect(img.components.transform.y).toBe(20);
    expect(img.components.transform.width).toBe(50);
    expect(img.components.transform.height).toBe(40);
  });
});

describe('walker — filter', () => {
  it('attaches effects to a path with filter="url(#f)"', async () => {
    const svg = `<svg viewBox="0 0 100 100">
      <defs><filter id="f"><feGaussianBlur stdDeviation="4"/></filter></defs>
      <path d="M 0 0 L 10 0 Z" filter="url(#f)"/>
    </svg>`;
    const { tree } = await parseSvg(svg);
    const path = (tree as any)._children[0];
    expect(path.components.effects?.effects).toHaveLength(1);
    expect(path.components.effects.effects[0].type).toBe('blur');
    expect(path.components.effects.effects[0].radius).toBe(4);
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
    expect(skipReport.skipped.some((s) => s.kind === 'use-broken-ref')).toBe(true);
  });
});

describe('walker — fill-rule inheritance', () => {
  it('inherits fill-rule from <g> to descendant paths', async () => {
    const svg = `<svg viewBox="0 0 10 10"><g fill-rule="evenodd"><path d="M 0 0 L 1 0 Z"/></g></svg>`;
    const { tree } = await parseSvg(svg);
    const group = (tree as any)._children[0];
    const path = (group as any)._children[0];
    expect(path.components.path.fillRule).toBe('evenodd');
  });
});

describe('walker — skip report', () => {
  it('reports a broken <use> reference', async () => {
    const svg = `<svg viewBox="0 0 100 100"><use href="#missing"/></svg>`;
    const { skipReport } = await parseSvg(svg);
    expect(skipReport.skipped.some((s) => s.kind === 'use-broken-ref')).toBe(true);
  });

  it('reports <mask>, <pattern>, <marker>', async () => {
    const svg = `<svg viewBox="0 0 100 100"><mask id="m"/><pattern id="p"/><marker id="mk"/></svg>`;
    const { skipReport } = await parseSvg(svg);
    const kinds = skipReport.skipped.map((s) => s.kind);
    expect(kinds).toContain('mask');
    expect(kinds).toContain('pattern');
    expect(kinds).toContain('marker');
  });

  it('reports <animate> when it appears as a direct child of the SVG', async () => {
    // The walker visits direct children of SVG (and <g>); <animate> nested inside
    // a <path> is not visited since path children are not traversed.
    const svg = `<svg viewBox="0 0 100 100"><animate attributeName="viewBox" values="0 0 100 100" dur="1s"/></svg>`;
    const { skipReport } = await parseSvg(svg);
    expect(skipReport.skipped.some((s) => s.kind === 'animate')).toBe(true);
  });
});
