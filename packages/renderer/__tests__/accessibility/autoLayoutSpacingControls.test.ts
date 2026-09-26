import { describe, expect, it } from 'vitest';
import {
  screenToWorld,
  worldToScreen,
  type ViewportState,
} from '@repo/engine/geometry';
import { DEFAULT_FLEX_LAYOUT, type FlexLayout } from '@repo/engine/layout';
import { LocalScene } from '@repo/engine/scene';
import {
  createStandaloneSceneGraph,
  createTestNode,
} from '@repo/engine/testing';
import { projectAutoLayoutSpacingControls } from '../../src/accessibility';
import { resolveAutoLayoutCanvasState } from '../../src/render-core/chrome/autoLayoutCanvasState';
import { makeHarness } from '../interactions/_selectionHarness';

function fixture(layout: Partial<FlexLayout> = {}, count = 3) {
  const graph = createStandaloneSceneGraph();
  const frame = createTestNode('frame', {
    transform: { x: 0, y: 0, width: 240, height: 120 },
    children: {
      clipContent: false,
      flexLayout: {
        ...DEFAULT_FLEX_LAYOUT,
        sizing: { horizontal: 'fixed', vertical: 'fixed' },
        padding: { top: 12, right: 12, bottom: 12, left: 12 },
        distribution: { mode: 'packed', gap: 12 },
        ...layout,
      },
    },
  });
  graph.addNode(frame);
  const children = Array.from({ length: count }, (_, i) => {
    const child = createTestNode('rect', {
      transform: { x: 12 + i * 52, y: 12, width: 40, height: 30 },
    });
    graph.addNode(child, frame.id);
    return child;
  });
  const h = makeHarness(graph);
  h.ctx.localScene = new LocalScene(graph);
  h.ctx.state.select([{ kind: 'node', nodeId: frame.id }]);
  return { ...h, graph, frame, children };
}

const short = (name: string) =>
  name.replace(/^.* — /, '').replace(/ handle$/, '');
const names = (f: ReturnType<typeof fixture>) =>
  projectAutoLayoutSpacingControls(f.ctx.state).map((c) => short(c.name));

describe('projectAutoLayoutSpacingControls', () => {
  it('names each editable padding and main gap knob in chrome order', () => {
    const f = fixture();
    const controls = projectAutoLayoutSpacingControls(f.ctx.state);
    expect(controls[0]!.name).toBe(`${f.frame.name} — top padding handle`);
    expect(controls.map((c) => short(c.name))).toEqual([
      'top padding',
      'right padding',
      'bottom padding',
      'left padding',
      'gap 1',
      'gap 2',
    ]);
    for (const control of controls) {
      expect(control.ownerId).toBe(f.frame.id);
      expect(control.kind).toBe('auto-layout-spacing-handle');
      expect(control.role).toBe('button');
    }
  });

  it('centres each box on the knob it names, and a press there edits that knob', () => {
    const f = fixture();
    const viewport: ViewportState = { x: 40, y: -20, scale: 2 };
    const state = { ...f.ctx.state, getViewport: () => viewport };
    const context = { ...f.ctx, state };
    const controls = projectAutoLayoutSpacingControls(state);
    const pointer = { x: 120, y: 60 };
    const canvas = resolveAutoLayoutCanvasState(context, pointer);
    expect(controls).toHaveLength(canvas!.handles.length);
    canvas!.handles.forEach((handle, index) => {
      const { x, y, width, height } = controls[index]!.screenBounds;
      const centre = { x: x + width / 2, y: y + height / 2 };
      const expected = worldToScreen(handle.position, viewport);
      expect(centre.x).toBeCloseTo(expected.x);
      expect(centre.y).toBeCloseTo(expected.y);
      // Every point of the box lies inside the knob's hit radius.
      for (const corner of [
        { x, y },
        { x: x + width, y: y + height },
      ]) {
        const hit = resolveAutoLayoutCanvasState(
          context,
          screenToWorld(corner.x, corner.y, viewport),
        )?.editHit;
        expect(hit?.handle.id).toBe(handle.id);
      }
    });
  });

  it('names a lone gap without a number and a Wrap counter gap as a row gap', () => {
    expect(names(fixture({}, 2))).toEqual([
      'top padding',
      'right padding',
      'bottom padding',
      'left padding',
      'gap',
    ]);
    const f = fixture(
      { wrap: true, counterAxis: { mode: 'auto', gap: 16 } },
      4,
    );
    f.graph.updateComponent(f.frame.id, 'transform', { width: 116 });
    f.children.forEach((child, index) =>
      f.graph.updateComponent(child.id, 'transform', {
        x: 12 + (index % 2) * 52,
        y: 12 + Math.floor(index / 2) * 46,
      }),
    );
    expect(names(f)).toEqual([
      'top padding',
      'right padding',
      'bottom padding',
      'left padding',
      'gap 1',
      'gap 2',
      'row gap',
    ]);
  });

  it('exposes no knob for an Auto gap', () => {
    expect(
      names(fixture({ distribution: { mode: 'between', gap: 12 } })),
    ).toEqual([
      'top padding',
      'right padding',
      'bottom padding',
      'left padding',
    ]);
  });

  it('exposes nothing when chrome shows no editable knobs', () => {
    const multi = fixture();
    const other = createTestNode('rect');
    multi.graph.addNode(other);
    multi.ctx.state.select([
      { kind: 'node', nodeId: multi.frame.id },
      { kind: 'node', nodeId: other.id },
    ]);
    expect(names(multi)).toEqual([]);

    const child = fixture();
    child.ctx.state.select([{ kind: 'node', nodeId: child.children[0]!.id }]);
    expect(names(child)).toEqual([]);

    const tool = fixture();
    tool.setActiveTool('rectangle');
    expect(names(tool)).toEqual([]);

    const plain = fixture({}, 0);
    plain.graph.removeComponent(plain.frame.id, 'children');
    expect(names(plain)).toEqual([]);
  });
});
