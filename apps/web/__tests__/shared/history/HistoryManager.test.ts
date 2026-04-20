import { describe, expect, it } from 'vitest';
import { HistoryManager } from '@/shared/history/HistoryManager';
import type { WorkspaceSnapshot } from '@/shared/history/types';

const makeSnap = (label: string, seed = 0): WorkspaceSnapshot => ({
  scene: { seed } as unknown as WorkspaceSnapshot['scene'],
  variables: { seed } as unknown as WorkspaceSnapshot['variables'],
  timestamp: seed,
  label,
});

describe('HistoryManager', () => {
  it('starts with no undo/redo available', () => {
    const h = new HistoryManager({
      capture: () => makeSnap('state'),
      restore: () => {},
    });
    expect(h.canUndo()).toBe(false);
    expect(h.canRedo()).toBe(false);
  });

  it('captures snapshots and allows undo', () => {
    let current = makeSnap('initial', 0);
    const restored: WorkspaceSnapshot[] = [];
    const h = new HistoryManager({
      capture: () => structuredClone(current),
      restore: (snap) => { restored.push(snap); current = snap; },
    });

    h.capture('action 1');
    current = makeSnap('after-1', 1);
    expect(h.canUndo()).toBe(true);

    h.undo();
    expect(restored).toHaveLength(1);
    expect(restored[0]!.timestamp).toBe(0);
  });

  it('redo replays an undone action', () => {
    let current = makeSnap('initial', 0);
    const restored: WorkspaceSnapshot[] = [];
    const h = new HistoryManager({
      capture: () => structuredClone(current),
      restore: (snap) => { restored.push(snap); current = snap; },
    });

    h.capture('A');
    current = makeSnap('after-A', 1);
    h.capture('B');
    current = makeSnap('after-B', 2);

    h.undo();
    expect(restored.at(-1)!.timestamp).toBe(1);
    h.undo();
    expect(restored.at(-1)!.timestamp).toBe(0);
    h.redo();
    expect(restored.at(-1)!.timestamp).toBe(1);
  });

  it('coalesces consecutive captures with the same key within the window', () => {
    let current = makeSnap('initial', 0);
    const h = new HistoryManager({
      capture: () => structuredClone(current),
      restore: () => {},
    });

    h.capture('drag node', { coalesceKey: 'drag:node-1' });
    current = makeSnap('t1', 1);
    h.capture('drag node', { coalesceKey: 'drag:node-1' });
    current = makeSnap('t2', 2);
    h.capture('drag node', { coalesceKey: 'drag:node-1' });

    expect(h.stackSize()).toBe(1);
  });

  it('does not coalesce different keys', () => {
    const h = new HistoryManager({
      capture: () => makeSnap('s'),
      restore: () => {},
    });

    h.capture('a', { coalesceKey: 'k1' });
    h.capture('b', { coalesceKey: 'k2' });
    h.capture('c', { coalesceKey: 'k1' });

    expect(h.stackSize()).toBe(3);
  });

  it('clears redo stack on new capture after undo', () => {
    const h = new HistoryManager({
      capture: () => makeSnap('s'),
      restore: () => {},
    });

    h.capture('A');
    h.capture('B');
    h.undo();
    expect(h.canRedo()).toBe(true);

    h.capture('C');
    expect(h.canRedo()).toBe(false);
  });

  it('clear() empties both stacks', () => {
    const h = new HistoryManager({
      capture: () => makeSnap('s'),
      restore: () => {},
    });

    h.capture('A');
    h.capture('B');
    h.undo();
    h.clear();
    expect(h.canUndo()).toBe(false);
    expect(h.canRedo()).toBe(false);
    expect(h.stackSize()).toBe(0);
  });
});
