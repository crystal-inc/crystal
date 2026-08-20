/**
 * Getting back to the paired file: the desktop application first, the browser
 * when nothing answered.
 *
 * The order and the condition are what is pinned here. A machine WITH Figma
 * installed and a machine WITHOUT it are the two cases, and the second is the
 * one the fallback exists for — a link that opens nothing is worse than a slower
 * one.
 */

import { describe, expect, it } from 'vitest';
import type { FileLink } from '@repo/canvas-sync/record';
import {
  DESKTOP_HANDOFF_MS,
  openPairedFile,
  type PairedFileEnvironment,
} from '@/features/canvas-sync/openPairedFile';

const LINK: FileLink = {
  target: 'figma',
  key: 'aBcD1234efGH',
  desktopUrl: 'figma://design/aBcD1234efGH/Cover',
  webUrl: 'https://www.figma.com/design/aBcD1234efGH/Cover',
};

function environment(stillHere: () => boolean): {
  readonly env: PairedFileEnvironment;
  readonly calls: string[];
  readonly waited: number[];
} {
  const calls: string[] = [];
  const waited: number[] = [];
  return {
    calls,
    waited,
    env: {
      handOff: (url) => calls.push(`handOff ${url}`),
      openInBrowser: (url) => calls.push(`browser ${url}`),
      stillHere,
      wait: async (ms) => {
        waited.push(ms);
      },
    },
  };
}

describe('openPairedFile', () => {
  it('hands the scheme over first, and stops there when something took it', async () => {
    // The desktop application is the better experience and the only one that can
    // load a development build of the plugin, so it is tried first — and opening
    // a browser tab as well would put the file in two places for one press.
    const { env, calls, waited } = environment(() => false);

    expect(await openPairedFile(LINK, env)).toBe('desktop');
    expect(calls).toEqual(['handOff figma://design/aBcD1234efGH/Cover']);
    expect(waited).toEqual([DESKTOP_HANDOFF_MS]);
  });

  it('falls back to the browser when the machine never went away', async () => {
    // A machine with nothing registered for `figma://` stays exactly where it
    // is. That is the only signal a page gets, and it is enough.
    const { env, calls } = environment(() => true);

    expect(await openPairedFile(LINK, env)).toBe('browser');
    expect(calls).toEqual([
      'handOff figma://design/aBcD1234efGH/Cover',
      'browser https://www.figma.com/design/aBcD1234efGH/Cover',
    ]);
  });

  it('looks AFTER waiting, never before', async () => {
    // Looking first would read "still here" off a hand-off that has not had time
    // to happen, and every machine would get a browser tab.
    const seen: string[] = [];
    await openPairedFile(LINK, {
      handOff: () => seen.push('handOff'),
      openInBrowser: () => seen.push('browser'),
      stillHere: () => {
        seen.push('look');
        return true;
      },
      wait: async () => {
        seen.push('wait');
      },
    });

    expect(seen).toEqual(['handOff', 'wait', 'look', 'browser']);
  });
});
