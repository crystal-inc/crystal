import { describe, it, expect, beforeEach } from 'vitest';
import {
  useAiAgentStore,
  placeBesideRoots,
  placeBesidePreferringSelection,
  type PlacementGraphReader,
} from '@/features/editor/core/stores/aiAgent';
import type { BaseNode } from '@repo/engine/nodes';

describe('placeBesideRoots — placeholder frame position', () => {
  it('places at the world origin when there are no roots', () => {
    expect(placeBesideRoots([])).toEqual({ x: 0, y: 0 });
  });

  it('places beside the right-most root (max right edge + 100 gap), aligned to the top-most root', () => {
    const roots = [
      { x: 0, y: 50, width: 200, height: 400 }, // right edge 200
      { x: 300, y: 20, width: 150, height: 300 }, // right edge 450, top 20
    ];
    expect(placeBesideRoots(roots)).toEqual({ x: 450 + 100, y: 20 });
  });

  it('handles a single root', () => {
    expect(placeBesideRoots([{ x: 10, y: 10, width: 100, height: 100 }])).toEqual({
      x: 110 + 100,
      y: 10,
    });
  });

  it('handles negative coordinates', () => {
    const roots = [{ x: -500, y: -200, width: 100, height: 100 }];
    expect(placeBesideRoots(roots)).toEqual({ x: -400 + 100, y: -200 });
  });
});

describe('placeBesidePreferringSelection — placeholder position prefers selection', () => {
  // Minimal node stub — only the fields the helper reads.
  const node = (
    id: string,
    transform: { x: number; y: number; width: number; height: number },
    parentId: string | null = null,
  ): BaseNode =>
    ({
      id,
      type: 'frame',
      name: id,
      parentId,
      components: { transform },
    }) as unknown as BaseNode;

  /** Build a reader from a flat node map (parentId links express the hierarchy). */
  const reader = (nodes: Record<string, BaseNode>): PlacementGraphReader => ({
    getNode: (id) => nodes[id],
    getRootIds: () => Object.values(nodes).filter((n) => n.parentId === null).map((n) => n.id),
    getAncestors: (id) => {
      const out: BaseNode[] = [];
      let cur = nodes[id];
      while (cur?.parentId) {
        const parent = nodes[cur.parentId];
        if (!parent) break;
        out.push(parent);
        cur = parent;
      }
      return out;
    },
  });

  it('places to the RIGHT of the selected node (right edge + 100 gap, aligned to its top)', () => {
    const r = reader({ a: node('a', { x: 100, y: 40, width: 300, height: 600 }) });
    expect(placeBesidePreferringSelection(r, ['a'])).toEqual({ x: 100 + 300 + 100, y: 40 });
  });

  it('resolves a nested selection up to its top-level frame ancestor', () => {
    const root = node('root', { x: 200, y: 10, width: 400, height: 800 });
    const child = node('child', { x: 50, y: 50, width: 100, height: 100 }, 'root');
    const r = reader({ root, child });
    // Selecting the child positions beside the ROOT's right edge, not the child.
    expect(placeBesidePreferringSelection(r, ['child'])).toEqual({ x: 200 + 400 + 100, y: 10 });
  });

  it('falls back to placeBesideRoots when there is no selection', () => {
    const nodes = {
      a: node('a', { x: 0, y: 50, width: 200, height: 400 }),
      b: node('b', { x: 300, y: 20, width: 150, height: 300 }),
    };
    const r = reader(nodes);
    const expected = placeBesideRoots([nodes.a, nodes.b].map((n) => n.components.transform));
    expect(placeBesidePreferringSelection(r, [])).toEqual(expected);
    expect(placeBesidePreferringSelection(r, [])).toEqual({ x: 450 + 100, y: 20 });
  });

  it('falls back to placeBesideRoots when the selected id is not in the graph', () => {
    const a = node('a', { x: 10, y: 10, width: 100, height: 100 });
    const r = reader({ a });
    expect(placeBesidePreferringSelection(r, ['missing'])).toEqual({ x: 110 + 100, y: 10 });
  });

  it('falls back to the world origin when there is no selection and no roots', () => {
    expect(placeBesidePreferringSelection(reader({}), [])).toEqual({ x: 0, y: 0 });
  });
});

describe('useAiAgentStore — live status narration', () => {
  beforeEach(() => {
    useAiAgentStore.setState({ currentStatus: null, status: 'idle', events: [] });
  });

  it('starts with no current status', () => {
    expect(useAiAgentStore.getState().currentStatus).toBeNull();
  });

  it('clear() resets currentStatus to null', () => {
    useAiAgentStore.setState({ currentStatus: 'Building Header…' });
    useAiAgentStore.getState().clear();
    expect(useAiAgentStore.getState().currentStatus).toBeNull();
  });

  it('stop() resets currentStatus to null', () => {
    useAiAgentStore.setState({ currentStatus: 'Adjusting layout…' });
    useAiAgentStore.getState().stop();
    expect(useAiAgentStore.getState().currentStatus).toBeNull();
  });

  it('reduceApplyingStatus picks up the label from an applying event', () => {
    const { reduceCurrentStatus } = useAiAgentStore.getState();
    expect(
      reduceCurrentStatus('Reading…', {
        type: 'applying',
        index: 0,
        opCount: 1,
        label: 'Building Header…',
      }),
    ).toBe('Building Header…');
  });

  it('reduceCurrentStatus keeps the previous status when an event has no label', () => {
    const { reduceCurrentStatus } = useAiAgentStore.getState();
    expect(reduceCurrentStatus('Building Header…', { type: 'text', text: 'hi' })).toBe(
      'Building Header…',
    );
    expect(
      reduceCurrentStatus('Building Header…', { type: 'applying', index: 1, opCount: 1 }),
    ).toBe('Building Header…');
  });
});

describe('useAiAgentStore — AI mode flag', () => {
  beforeEach(() => {
    useAiAgentStore.setState({ aiMode: false });
  });

  it('starts with AI mode off', () => {
    expect(useAiAgentStore.getState().aiMode).toBe(false);
  });

  it('setAiMode flips the flag', () => {
    useAiAgentStore.getState().setAiMode(true);
    expect(useAiAgentStore.getState().aiMode).toBe(true);
    useAiAgentStore.getState().setAiMode(false);
    expect(useAiAgentStore.getState().aiMode).toBe(false);
  });

  it('toggleAiMode toggles the flag', () => {
    useAiAgentStore.getState().toggleAiMode();
    expect(useAiAgentStore.getState().aiMode).toBe(true);
    useAiAgentStore.getState().toggleAiMode();
    expect(useAiAgentStore.getState().aiMode).toBe(false);
  });
});
