import { describe, expect, it } from 'vitest';
import { generateId } from '@repo/shared';
import { withPinnedNonDeterminism } from '../src/env/withPinnedNonDeterminism';

/**
 * `withPinnedNonDeterminism` has shipped, unreviewed at the round-trip level,
 * twice before under this same shape and been wrong both times:
 *
 *   - Task 4: `setIdGenerator` was documented as restored and was not.
 *   - Task 5: `restore()` was documented as reverting the environment and did
 *     not revert `devicePixelRatio` (default 1 → stubbed 2 → after restore
 *     still 2).
 *
 * Both were caught only by a test that captured state, installed, restored,
 * and compared against the capture — never by reading the restore code. This
 * file is that test for this module.
 */
describe('withPinnedNonDeterminism', () => {
  it('pins every global while active, and restores each one to its exact original function afterward', async () => {
    const originalRandom = Math.random;
    const originalRandomUUID = crypto.randomUUID;
    const originalDateNow = Date.now;

    let pinnedRandom: number | undefined;
    let firstPinnedUUID: string | undefined;
    let secondPinnedUUID: string | undefined;
    let pinnedNow: number | undefined;
    let pinnedGeneratedId: string | undefined;

    await withPinnedNonDeterminism(async () => {
      pinnedRandom = Math.random();
      firstPinnedUUID = crypto.randomUUID();
      secondPinnedUUID = crypto.randomUUID();
      pinnedNow = Date.now();
      pinnedGeneratedId = generateId();
    });

    // The pins took effect while active.
    expect(pinnedRandom).toBe(0.5);
    expect(firstPinnedUUID).toBe('00000000-0000-4000-8000-000000000001');
    expect(secondPinnedUUID).toBe('00000000-0000-4000-8000-000000000002');
    expect(pinnedNow).toBe(1_700_000_000_000);
    expect(pinnedGeneratedId).toBe('pin-1');

    // Restored — IDENTITY, not just similar behavior: the exact function
    // reference is back, proving it was put back rather than swapped for a
    // different function that happens to look unpinned.
    expect(Math.random).toBe(originalRandom);
    expect(crypto.randomUUID).toBe(originalRandomUUID);
    expect(Date.now).toBe(originalDateNow);

    // Restored — BEHAVIOR too, so identity alone (which a no-op restore of
    // the wrong variable could also satisfy by accident) isn't the whole
    // proof.
    const postRandom = Math.random();
    expect(postRandom).toBeGreaterThanOrEqual(0);
    expect(postRandom).toBeLessThan(1);
    expect(postRandom).not.toBe(0.5); // real Math.random landing on exactly
    // 0.5 is astronomically unlikely — not a proof by exclusion, but the
    // strongest cheap signal available without controlling the RNG's seed.
    expect(crypto.randomUUID()).not.toMatch(/^00000000-0000-4000-8000-/);
    expect(Date.now()).toBeGreaterThan(pinnedNow!);

    // `generateId()` cannot be checked by identity — `@repo/shared` exposes
    // no getter for the currently-installed generator (see this module's own
    // doc comment for why), so there is no captured "original function" to
    // compare against, unlike the three globals above. The strongest
    // assertion available is on its OBSERVABLE OUTPUT SHAPE: the restore
    // resets to `@repo/shared`'s documented default (bare incrementing
    // digits), so a post-restore id can be asserted to no longer carry the
    // pin's `pin-` prefix and to match the default shape instead.
    const postId = generateId();
    expect(postId).not.toMatch(/^pin-/);
    expect(postId).toMatch(/^\d+$/);
  });

  it('restores every global even when the pinned function throws', async () => {
    const originalRandom = Math.random;
    const originalRandomUUID = crypto.randomUUID;
    const originalDateNow = Date.now;

    await expect(
      withPinnedNonDeterminism(async () => {
        // Prove the pin is actually active at the failure point, not just
        // that a throw happens to be survivable.
        expect(Math.random()).toBe(0.5);
        throw new Error('boom');
      }),
    ).rejects.toThrow('boom');

    expect(Math.random).toBe(originalRandom);
    expect(crypto.randomUUID).toBe(originalRandomUUID);
    expect(Date.now).toBe(originalDateNow);
    expect(generateId()).toMatch(/^\d+$/);
    expect(generateId()).not.toMatch(/^pin-/);
  });

  it('two sequential pinned windows do not contaminate each other — each starts its own counters fresh', async () => {
    const firstUUIDs: string[] = [];
    const secondUUIDs: string[] = [];
    let firstId: string | undefined;
    let secondId: string | undefined;

    await withPinnedNonDeterminism(async () => {
      firstUUIDs.push(crypto.randomUUID(), crypto.randomUUID());
      firstId = generateId();
    });
    await withPinnedNonDeterminism(async () => {
      secondUUIDs.push(crypto.randomUUID(), crypto.randomUUID());
      secondId = generateId();
    });

    // If the SECOND window silently reused or continued the FIRST window's
    // counters, its first uuid/id would read "…003" / "pin-3" instead of
    // restarting at 1 — exactly what a leaked-counter regression looks like.
    expect(firstUUIDs).toEqual([
      '00000000-0000-4000-8000-000000000001',
      '00000000-0000-4000-8000-000000000002',
    ]);
    expect(secondUUIDs).toEqual([
      '00000000-0000-4000-8000-000000000001',
      '00000000-0000-4000-8000-000000000002',
    ]);
    expect(firstId).toBe('pin-1');
    expect(secondId).toBe('pin-1');
  });
});
