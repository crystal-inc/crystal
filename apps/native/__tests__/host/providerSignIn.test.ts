import { describe, expect, it, vi } from 'vitest';
import {
  callbackCode,
  createProviderSignIn,
} from '../../src/host/providerSignIn';

const START_URL =
  'https://api.test/auth/oidc/google/start?client=native&code_challenge=abc';

/** The OS side: a browser that records what it opened, and deep links the test delivers. */
function system() {
  const handlers = new Set<(urls: string[]) => void>();
  const opened: string[] = [];
  const ports = {
    openUrl: vi.fn(async (url: string) => {
      opened.push(url);
    }),
    onOpenUrl: vi.fn(async (handler: (urls: string[]) => void) => {
      handlers.add(handler);
      return () => handlers.delete(handler);
    }),
  };
  return {
    ports,
    opened,
    listening: () => handlers.size,
    deliver(...urls: string[]) {
      for (const handler of [...handlers]) handler(urls);
    },
  };
}

/** Lets the attempt reach "browser opened, waiting for the link". */
const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

describe('provider sign-in through the system browser', () => {
  it('waits for the first valid callback to the active browser sign-in', async () => {
    const os = system();
    const signIn = createProviderSignIn(os.ports);

    expect(os.listening()).toBe(0);
    os.deliver('crystal-auth://callback?code=stale');
    const pending = signIn(START_URL, new AbortController().signal);
    await settle();
    os.deliver(
      'crystal-auth://callback',
      'crystal-auth://callback?code=',
      'crystal-auth://elsewhere?code=forged',
      'https://evil.test/callback?code=forged',
      'not a url',
    );
    let result: unknown = 'waiting';
    void pending.then((value) => {
      result = value;
    });
    await settle();
    expect(result).toBe('waiting');

    os.deliver('crystal-auth://callback?code=real');
    await expect(pending).resolves.toEqual({ code: 'real' });
    // The start names this build's scheme, so the server returns the code to this app.
    expect(os.opened).toEqual([`${START_URL}&scheme=crystal-auth`]);
    expect(os.listening()).toBe(0);
  });

  it('stops waiting when the product gives up', async () => {
    const os = system();
    const signIn = createProviderSignIn(os.ports);
    const attempt = new AbortController();

    const pending = signIn(START_URL, attempt.signal);
    await settle();
    attempt.abort();

    await expect(pending).resolves.toBeNull();
    expect(os.listening()).toBe(0);
  });

  it('lets a newer attempt supersede an older one, whose late code is not handed to anyone', async () => {
    const os = system();
    const signIn = createProviderSignIn(os.ports);

    const first = signIn(START_URL, new AbortController().signal);
    await settle();
    const second = signIn(START_URL, new AbortController().signal);

    await expect(first).resolves.toBeNull();
    await settle();
    os.deliver('crystal-auth://callback?code=for-second');
    await expect(second).resolves.toEqual({ code: 'for-second' });
  });

  it('reads exactly the callback shape', () => {
    expect(callbackCode('crystal-auth://callback?code=abc')).toBe('abc');
    expect(
      callbackCode('crystal-auth://callback?code=' + 'x'.repeat(513)),
    ).toBeNull();
    expect(callbackCode('crystal-auth://callback?token=abc')).toBeNull();
  });

  it.each(['crystal-auth-dev-898c3b4ab794', 'crystal-auth-dev-preview'])(
    'routes provider sign-in exclusively to the installed %s app',
    async (scheme) => {
      vi.stubEnv('VITE_NATIVE_AUTH_SCHEME', scheme);
      vi.resetModules();
      try {
        const { createProviderSignIn: createInstalledSignIn } =
          await import('../../src/host/providerSignIn');
        const os = system();
        const pending = createInstalledSignIn(os.ports)(
          START_URL,
          new AbortController().signal,
        );
        await settle();
        expect(os.opened).toEqual([`${START_URL}&scheme=${scheme}`]);
        os.deliver('crystal-auth://callback?code=stable');
        os.deliver(`${scheme}://callback?code=installed`);
        await expect(pending).resolves.toEqual({ code: 'installed' });
      } finally {
        vi.unstubAllEnvs();
        vi.resetModules();
      }
    },
  );
});
