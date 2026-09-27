import { afterEach, describe, expect, it } from 'vitest';
import { WorkspaceTesting } from '@repo/workspace/testing';
import { createNode } from '@repo/engine/nodes';
import { uniformValue } from '@repo/shared';
import { runWorkspaceAction } from '@/features/editor/core/workspace/workspaceActions';
import { acquireProjection } from '@/features/canvas-autocomplete/projection/docProjection';
import {
  createEditHistoryBuffer,
  RECENT_EDIT_WINDOW_MS,
} from '@/features/canvas-autocomplete/editHistory/editHistoryBuffer';

const cleanups: (() => void)[] = [];
afterEach(() => {
  while (cleanups.length) cleanups.pop()!();
});

async function setup() {
  const doc = await WorkspaceTesting.open({ workspaceId: `hist-${crypto.randomUUID()}` });
  const page = doc.getPages()[0]!;
  for (const [i, id] of ['a', 'b'].entries())
    page.sceneGraph.addNode({
      ...createNode('rect', {
        transform: { x: i * 120, y: 0, width: 100, height: 80, rotation: 0 },
        cornerRadius: { cornerRadius: uniformValue(0) },
      }),
      id,
    });
  const handle = acquireProjection(doc);
  let now = 1_000;
  const buffer = createEditHistoryBuffer({ doc, projection: handle.projection, now: () => now });
  cleanups.push(() => {
    buffer.dispose();
    handle.release();
  });
  return {
    doc,
    page,
    buffer,
    tick: (ms: number) => {
      now += ms;
    },
  };
}

describe('editHistoryBuffer', () => {
  it('records a committed attribute change as a unidiff and marks the attribute authored', async () => {
    const { doc, page, buffer } = await setup();
    await runWorkspaceAction(doc, 'Set radius', (m) => {
      m.scene(page.id).updateComponent('a', 'cornerRadius', { cornerRadius: uniformValue(12) });
    });
    const recent = buffer.recent();
    expect(recent).toHaveLength(1);
    expect(recent[0]!.nodeIds).toEqual(['a']);
    expect(recent[0]!.attrs).toEqual(['radius']);
    expect(recent[0]!.unidiff).toContain('+<Rect id="a"');
    expect(recent[0]!.unidiff).toContain('radius={12}');
    expect(buffer.authoredKeys(page.id).has('a:radius')).toBe(true);
  });

  it('forgets records older than the window but keeps authored keys; ignores the autocomplete label', async () => {
    const { doc, page, buffer, tick } = await setup();
    await runWorkspaceAction(doc, 'Set radius', (m) => {
      m.scene(page.id).updateComponent('a', 'cornerRadius', { cornerRadius: uniformValue(12) });
    });
    tick(RECENT_EDIT_WINDOW_MS + 1);
    expect(buffer.recent()).toHaveLength(0);
    expect(buffer.authoredKeys(page.id).has('a:radius')).toBe(true);
    await runWorkspaceAction(doc, 'Autocomplete', (m) => {
      m.scene(page.id).updateComponent('b', 'cornerRadius', { cornerRadius: uniformValue(12) });
    });
    expect(buffer.recent()).toHaveLength(0);
    expect(buffer.authoredKeys(page.id).has('b:radius')).toBe(false);
  });

  it('keeps at most eight records, newest last', async () => {
    const { doc, page, buffer, tick } = await setup();
    for (let i = 1; i <= 10; i += 1) {
      await runWorkspaceAction(doc, 'Move', (m) => {
        m.scene(page.id).updateComponent('a', 'transform', { x: i });
      });
      tick(10);
    }
    const recent = buffer.recent();
    expect(recent).toHaveLength(8);
    expect(recent[7]!.unidiff).toContain('x={10}');
  });
});
