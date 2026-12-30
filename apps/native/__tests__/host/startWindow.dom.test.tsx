import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { runInNewContext } from 'node:vm';
import { expect, it, vi } from 'vitest';
import { decodeStoredThemePreference } from '@/shared/stores/compatibility/theme';

const source = readFileSync(resolve('index.html'), 'utf8');
const script = new DOMParser()
  .parseFromString(source, 'text/html')
  .querySelector('script:not([src])')!.textContent;

function page(raw: string | null, systemDark: boolean, fail = false) {
  const document = window.document.implementation.createHTMLDocument();
  const invoke = vi.fn(async () => {
    if (fail) throw new Error('IPC unavailable');
  });
  runInNewContext(script, {
    document,
    MutationObserver,
    window: { __CRYSTAL_REVEAL_THEME__: true, __TAURI_INTERNALS__: { invoke } },
    localStorage: {
      getItem(key: string) {
        expect(key).toBe('app-theme');
        return raw;
      },
    },
    matchMedia: (query: string) => ({
      matches: query === '(prefers-color-scheme: dark)' && systemDark,
    }),
  });
  return { document, invoke };
}

it.each([true, false])(
  'matches the persisted theme before styles load (system dark %s)',
  (dark) => {
    for (const state of [
      undefined,
      null,
      false,
      {},
      [],
      ...['system', 'dark', 'light', 'future', false, null].flatMap((value) => [
        { theme: value },
        { preference: value, theme: dark ? 'light' : 'dark' },
      ]),
    ]) {
      const preference = decodeStoredThemePreference(state, 'system');
      const expected = preference === 'system' ? dark : preference === 'dark';
      for (const version of [undefined, 0, 'legacy', 1]) {
        // Zustand ignores numeric envelope versions it cannot migrate.
        const resolved = version === 1 ? dark : expected;
        const { document, invoke } = page(
          JSON.stringify({ state, version }),
          dark,
        );
        expect(document.documentElement.classList.contains('dark')).toBe(
          resolved,
        );
        expect(
          document.querySelector('#startup-backing')?.textContent,
        ).toContain(resolved ? '#111111' : '#f8f9fb');
        expect(invoke).toHaveBeenCalledWith('reveal_start_window', {
          dark: resolved,
        });
      }
    }
  },
);

it('survives missing and malformed storage and a failed invoke', async () => {
  for (const value of [null, '{']) {
    const { invoke } = page(value, true, true);
    expect(invoke).toHaveBeenCalledWith('reveal_start_window', { dark: true });
    await Promise.resolve();
  }
});

it('follows changes to the resolved product theme, ignoring unrelated classes', async () => {
  const { document, invoke } = page(null, false);
  document.documentElement.classList.add('macos');
  await Promise.resolve();
  document.documentElement.classList.add('dark');
  await Promise.resolve();
  document.documentElement.classList.remove('dark');
  await Promise.resolve();
  expect(invoke.mock.calls).toEqual(
    [false, true, false].map((dark) => ['reveal_start_window', { dark }]),
  );
});
