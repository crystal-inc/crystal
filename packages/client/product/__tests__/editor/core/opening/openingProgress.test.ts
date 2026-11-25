import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  OPENING_MILESTONES,
  STRETCH_LEAD,
  abandonOpening,
  beginOpening,
  getOpeningProgress,
  markOpening,
  openingBarPosition,
  resetOpeningProgressForTests,
  subscribeOpeningProgress,
  type OpeningProgress,
} from '@/features/editor/core/opening/openingProgress';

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

  describe('with a prelude', () => {
    const prelude = {
      kind: 'import',
      milestones: [
        { name: 'captured', defaultMs: 6000 },
        { name: 'written', defaultMs: 2000 },
      ],
      note: 'Importing e2e.com…',
    };
    const at = () => {
      const progress = getOpeningProgress('w')!;
      return openingBarPosition(progress, progress.reachedAt);
    };

    it('is one bar from the prelude through the opening, never going back', () => {
      beginOpening('w', { prelude });
      const positions = [at()];
      expect(getOpeningProgress('w')?.note).toBe('Importing e2e.com…');
      // Writing the page opens the document too: that opening joins nothing.
      beginOpening('w');
      markOpening('w', 'document');
      abandonOpening('w');
      positions.push(at());
      clock += 5000;
      markOpening('w', 'captured');
      positions.push(at());
      clock += 1000;
      markOpening('w', 'written');
      positions.push(at());
      // The file's own opening takes the same bar over.
      beginOpening('w');
      for (const milestone of OPENING_MILESTONES.slice(0, -1)) {
        clock += 100;
        markOpening('w', milestone);
        positions.push(at());
      }
      expect(getOpeningProgress('w')?.note).toBe('Importing e2e.com…');
      markOpening('w', 'painted');
      positions.push(1);
      expect(positions[0]).toBe(0);
      for (let i = 1; i < positions.length; i++)
        expect(positions[i]!).toBeGreaterThanOrEqual(positions[i - 1]!);
      expect(positions[3]!).toBeGreaterThan(0.5);
      expect(getOpeningProgress('w')).toBeNull();
    });

    it("ignores the file's own milestones until its own opening takes over", () => {
      beginOpening('w', { prelude });
      markOpening('w', 'captured');
      markOpening('w', 'written');
      markOpening('w', 'document');
      const before = getOpeningProgress('w')!.reached;
      beginOpening('w');
      markOpening('w', 'document');
      expect(getOpeningProgress('w')!.reached).toBeGreaterThan(before);
    });

    it('is abandoned by its owner while the prelude runs, by anyone after', () => {
      beginOpening('w', { prelude });
      abandonOpening('w', { prelude: true });
      expect(getOpeningProgress('w')).toBeNull();
      beginOpening('w', { prelude });
      markOpening('w', 'captured');
      markOpening('w', 'written');
      beginOpening('w');
      abandonOpening('w');
      expect(getOpeningProgress('w')).toBeNull();
    });

    it('paces the prelude by how long it took last time, for any file', () => {
      beginOpening('a', { prelude });
      clock += 1000;
      markOpening('a', 'captured');
      clock += 1000;
      markOpening('a', 'written');
      beginOpening('a');
      for (const milestone of OPENING_MILESTONES) markOpening('a', milestone);
      beginOpening('b', { prelude });
      expect(getOpeningProgress('b')?.expectedMs).toBe(1000);
    });
  });
});
