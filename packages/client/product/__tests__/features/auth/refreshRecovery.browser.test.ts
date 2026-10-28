import { expect, it } from 'vitest';
import { createCookieRefreshRecovery } from '@/features/auth/refreshRecovery';

it('coordinates independent recovery owners with the browser Web Lock and persisted nonce', async () => {
  const origin = 'https://refresh-recovery.example.test';
  const key = `crystal:auth-refresh:${origin}`;
  localStorage.removeItem(key);
  const first = createCookieRefreshRecovery(`${origin}/auth`);
  const second = createCookieRefreshRecovery(`${origin}/api`);
  let release!: () => void;
  let entered!: () => void;
  const released = new Promise<void>((done) => {
    release = done;
  });
  const started = new Promise<void>((done) => {
    entered = done;
  });
  let pending = '';
  let secondStarted = false;
  const firstRun = first.run(async () => {
    pending = first.attempt();
    entered();
    await released;
  });
  try {
    await started;
    const secondRun = second.run(async () => {
      secondStarted = true;
      expect(second.attempt()).toBe(pending);
      expect(localStorage.getItem(key)).toBe(pending);
      second.complete(pending);
    });
    await expect
      .poll(async () => {
        const state = await navigator.locks.query();
        return state.pending?.some((lock) => lock.name === key);
      })
      .toBe(true);
    expect(secondStarted).toBe(false);
    expect(localStorage.getItem(key)).toBe(pending);
    release();
    await firstRun;
    await secondRun;
    expect(secondStarted).toBe(true);
    expect(createCookieRefreshRecovery(origin).pending()).toBeNull();
  } finally {
    release();
    await firstRun;
    localStorage.removeItem(key);
  }
});
