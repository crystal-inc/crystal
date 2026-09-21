import { describe, expect, it } from 'vitest';
import { generateId } from '@repo/shared';
import { withPinnedNonDeterminism } from '../src/env/withPinnedNonDeterminism';

/**
 * `withPinnedNonDeterminism`'s restore contract has shipped wrong twice before under this same
 * shape, caught only by a test that captures state, installs, restores, and compares — never
 * by reading the restore code. This file is that test.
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

    // IDENTITY, not just similar behavior: the exact function reference is back.
    expect(Math.random).toBe(originalRandom);
    expect(crypto.randomUUID).toBe(originalRandomUUID);
    expect(Date.now).toBe(originalDateNow);

    // BEHAVIOR too — identity alone could be satisfied by a no-op restore of the wrong variable.
    const postRandom = Math.random();
    expect(postRandom).toBeGreaterThanOrEqual(0);
    expect(postRandom).toBeLessThan(1);
    expect(postRandom).not.toBe(0.5); // astronomically unlikely for real Math.random
    expect(crypto.randomUUID()).not.toMatch(/^00000000-0000-4000-8000-/);
    expect(Date.now()).toBeGreaterThan(pinnedNow!);

    // `generateId()` has no identity to check — `@repo/shared` exposes no getter for the
    // installed generator — so this asserts its OUTPUT SHAPE reverted to the documented default.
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

    // A leaked counter would show as the SECOND window's first uuid/id reading "…003"/"pin-3"
    // instead of restarting at 1.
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
