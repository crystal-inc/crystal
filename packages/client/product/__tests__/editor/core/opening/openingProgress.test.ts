import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  OPENING_MILESTONES,
  STRETCH_LEAD,
  abandonOpening,
  afterOpening,
  beginOpening,
  getOpeningProgress,
  markOpening,
  openingBarPosition,
  resetOpeningProgressForTests,
  subscribeOpeningProgress,
  type OpeningProgress,
} from '@/features/editor/core/opening/openingProgress';
import { installClientHost } from '@/platform/clientHostRegistry';
import type { ClientHost } from '@/platform/ClientHost';

let clock = 0;

function openThrough(workspaceId: string, stretches: readonly number[]) {
  beginOpening(workspaceId);
  OPENING_MILESTONES.forEach((milestone, index) => {
    clock += stretches[index]!;
    markOpening(workspaceId, milestone);
  });
}

describe('openingProgress', () => {
  beforeEach(() => {
    clock = 0;
    vi.spyOn(performance, 'now').mockImplementation(() => clock);
    const stored = new Map<string, string>();
    vi.stubGlobal('localStorage', {
      getItem: (key: string) => stored.get(key) ?? null,
      setItem: (key: string, value: string) => void stored.set(key, value),
    });
    resetOpeningProgressForTests();
  });
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('cancels closed-canvas cleanup before opening observers can start work', () => {
    const cancelCanvasCleanup = vi.fn();
    const uninstall = installClientHost({
      cancelCanvasCleanup,
    } as Partial<ClientHost> as ClientHost);
    const stop = subscribeOpeningProgress('w', () => {
      expect(cancelCanvasCleanup).toHaveBeenCalledOnce();
    });
    try {
      beginOpening('w');
      expect(cancelCanvasCleanup).toHaveBeenCalledOnce();
    } finally {
      stop();
      uninstall();
    }
  });

  it('is full only once the canvas has painted the file', () => {
    const seen: (OpeningProgress | null)[] = [];
    const stop = subscribeOpeningProgress('w', (progress) =>
      seen.push(progress),
    );
    beginOpening('w');
    for (const milestone of OPENING_MILESTONES.slice(0, -1)) {
      markOpening('w', milestone);
      expect(getOpeningProgress('w')?.reached).toBeLessThan(1);
    }
    markOpening('w', 'painted');
    expect(seen.at(-1)).toMatchObject({ reached: 1, next: 1, done: true });
    expect(getOpeningProgress('w')).toBeNull();
    stop();
  });

  it('ignores milestones out of order and outside an opening', () => {
    markOpening('w', 'document');
    expect(getOpeningProgress('w')).toBeNull();
    beginOpening('w');
    markOpening('w', 'engine');
    expect(getOpeningProgress('w')?.reached).toBe(0);
  });

  it('paces the next opening of a file by how long each stretch took last time', () => {
    openThrough('w', [100, 4000, 2000, 1000, 2900]);
    clock = 50_000;
    beginOpening('w');
    clock += 100;
    markOpening('w', 'document');
    const progress = getOpeningProgress('w')!;
    // The stretch to `document-loaded` was 4 s of 10 s last time.
    expect(progress.reached).toBeCloseTo(0.01);
    expect(progress.next).toBeCloseTo(0.41);
    expect(progress.expectedMs).toBe(4000);
  });

  it('moves toward the next milestone at that pace, and never onto it', () => {
    openThrough('w', [100, 4000, 2000, 1000, 2900]);
    beginOpening('w');
    markOpening('w', 'document');
    const progress = getOpeningProgress('w')!;
    const span = progress.next - progress.reached;
    expect(openingBarPosition(progress, progress.reachedAt + 2000)).toBeCloseTo(
      progress.reached + span * STRETCH_LEAD * 0.5,
    );
    expect(
      openingBarPosition(progress, progress.reachedAt + 60_000),
    ).toBeLessThan(progress.next);
  });

  it('forgets an opening that was abandoned and tells whoever watched it', () => {
    const seen: (OpeningProgress | null)[] = [];
    subscribeOpeningProgress('w', (progress) => seen.push(progress));
    beginOpening('w');
    abandonOpening('w');
    expect(getOpeningProgress('w')).toBeNull();
    expect(seen.at(-1)).toBeNull();
  });

  it('runs what waits for an opening once the canvas has painted, not before', () => {
    const run = vi.fn();
    beginOpening('w');
    markOpening('w', 'document');
    afterOpening('w', run);
    for (const milestone of ['document-loaded', 'engine', 'engine-ready'])
      markOpening('w', milestone as (typeof OPENING_MILESTONES)[number]);
    expect(run).not.toHaveBeenCalled();
    markOpening('w', 'painted');
    openThrough('w', [1, 1, 1, 1, 1]);
    expect(run).toHaveBeenCalledTimes(1);
  });

  it('runs it at once with no opening under way, and when an opening is given up', () => {
    const run = vi.fn();
    afterOpening('w', run);
    expect(run).toHaveBeenCalledTimes(1);
    beginOpening('w');
    afterOpening('w', run);
    abandonOpening('w');
    expect(run).toHaveBeenCalledTimes(2);
  });

  it('forgets what no longer waits', () => {
    const run = vi.fn();
    beginOpening('w');
    afterOpening('w', run)();
    abandonOpening('w');
    expect(run).not.toHaveBeenCalled();
  });
});
