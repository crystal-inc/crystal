import { describe, expect, it, vi } from 'vitest';
import {
  invitationTarget,
  nativeLinkTarget,
  receiveNativeInvitations,
} from '../../src/host/invitationDeepLink';

describe('native invitation delivery', () => {
  it('routes the configured fragment invitation without accepting it', () => {
    expect(
      invitationTarget(
        'crystal-auth://invitations#token=a%20b',
        'crystal-auth',
      ),
    ).toBe('/invitations#token=a+b');
    expect(
      invitationTarget(
        'crystal-auth-dev-s1://invitations#token=proof',
        'crystal-auth-dev-s1',
      ),
    ).toBe('/invitations#token=proof');
  });
});

it.each([
  'https://invitations#token=x',
  'crystal-auth-dev-s1://invitations#token=x',
  'crystal-auth://callback?code=x',
  'crystal-auth://other#token=x',
  'crystal-auth://user:pass@invitations#token=x',
  'crystal-auth://invitations:42#token=x',
  'crystal-auth://invitations/#token=x',
  'crystal-auth://invitations/path#token=x',
  'crystal-auth://invitations?token=x',
  'crystal-auth://invitations?#token=x',
  'crystal-auth://invitations#token=x&token=y',
  'crystal-auth://invitations#token=x&redirect=evil',
  'crystal-auth://invitations#token=',
  'crystal-auth://invitations#token=%ZZ',
  'crystal-auth://invitations#token=%FF',
  `crystal-auth://invitations#token=${'x'.repeat(257)}`,
])('refuses conflicting or malformed invitation %s', (link) => {
  expect(invitationTarget(link, 'crystal-auth')).toBeNull();
});
it('uses the existing nonempty max256 recipient contract', () => {
  expect(
    invitationTarget(
      `crystal-auth://invitations#token=${'x'.repeat(256)}`,
      'crystal-auth',
    ),
  ).not.toBeNull();
});

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}
function fixture() {
  const current = deferred<string[] | null>();
  const stop = vi.fn();
  let listener: (urls: string[]) => void = () => {};
  const deliver = vi.fn();
  const getCurrent = vi.fn(() => current.promise);
  const receiver = receiveNativeInvitations({
    scheme: 'crystal-auth',
    deliver,
    getCurrent,
    onOpenUrl: async (next) => {
      listener = next;
      return stop;
    },
  });
  return {
    receiver,
    deliver,
    current,
    stop,
    getCurrent,
    emit: (urls: string[]) => listener(urls),
  };
}
it('a newer warm invitation wins over the stale cold snapshot, and later reopen is allowed', async () => {
  const f = fixture();
  await vi.waitFor(() => expect(f.getCurrent).toHaveBeenCalledOnce());
  f.emit(['crystal-auth://invitations#token=newer']);
  f.current.resolve(['crystal-auth://invitations#token=older']);
  await f.receiver.ready;
  expect(f.deliver.mock.calls).toEqual([['/invitations#token=newer']]);
  f.emit(['crystal-auth://invitations#token=newer']);
  expect(f.deliver).toHaveBeenCalledTimes(2);
  f.receiver.dispose();
  f.emit(['crystal-auth://invitations#token=after']);
  expect(f.deliver).toHaveBeenCalledTimes(2);
  expect(f.stop).toHaveBeenCalledOnce();
});
it('ignores provider callbacks without losing a cold invitation', async () => {
  const f = fixture();
  f.emit(['crystal-auth://callback?code=provider']);
  f.current.resolve(['crystal-auth://invitations#token=cold']);
  await f.receiver.ready;
  expect(f.deliver.mock.calls).toEqual([['/invitations#token=cold']]);
  f.receiver.dispose();
});
it('releases a listener that finishes registration after disposal', async () => {
  const registration = deferred<() => void>();
  const stop = vi.fn();
  const getCurrent = vi.fn();
  const deliver = vi.fn();
  const receiver = receiveNativeInvitations({
    scheme: 'crystal-auth',
    deliver,
    getCurrent,
    onOpenUrl: () => registration.promise,
  });
  receiver.dispose();
  registration.resolve(stop);
  await receiver.ready;
  expect(stop).toHaveBeenCalledOnce();
  expect(getCurrent).not.toHaveBeenCalled();
  expect(deliver).not.toHaveBeenCalled();
});
it('disposal during cold lookup prevents late navigation', async () => {
  const f = fixture();
  await vi.waitFor(() => expect(f.getCurrent).toHaveBeenCalledOnce());
  f.receiver.dispose();
  f.current.resolve(['crystal-auth://invitations#token=cold']);
  await f.receiver.ready;
  expect(f.deliver).not.toHaveBeenCalled();
  expect(f.stop).toHaveBeenCalledOnce();
});

it('native release and instrumented local app allow only reading launch deep links', async () => {
  const { readFile } = await import('node:fs/promises');
  const base = JSON.parse(
    await readFile(
      new URL('../../src-tauri/capabilities/default.json', import.meta.url),
      'utf8',
    ),
  );
  const e2e = JSON.parse(
    await readFile(
      new URL('../../src-tauri/tauri.e2e.conf.json', import.meta.url),
      'utf8',
    ),
  );
  const e2eMain = e2e.app.security.capabilities.find(
    (value: unknown) =>
      typeof value === 'object' &&
      value !== null &&
      'identifier' in value &&
      value.identifier === 'e2e-main',
  );
  for (const capability of [base, e2eMain]) {
    expect(
      capability.permissions.filter(
        (permission: unknown) =>
          typeof permission === 'string' && permission.startsWith('deep-link:'),
      ),
    ).toEqual(['deep-link:allow-get-current']);
  }
});
it.each([
  ' crystal-auth://invitations#token=x',
  'crystal-auth://invitations#token=x\n',
])('rejects raw URL normalization %j', (link) => {
  expect(invitationTarget(link, 'crystal-auth')).toBeNull();
});
it('cold lookup failure keeps warm delivery available without exposing the plugin error', async () => {
  let emit: (urls: string[]) => void = () => {};
  const deliver = vi.fn();
  const stop = vi.fn();
  const error = vi.spyOn(console, 'error').mockImplementation(() => {});
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
  const receiver = receiveNativeInvitations({
    scheme: 'crystal-auth',
    deliver,
    getCurrent: async () => {
      throw new Error('crystal-auth://invitations#token=secret');
    },
    onOpenUrl: async (listener) => {
      emit = listener;
      return stop;
    },
  });
  try {
    await receiver.ready;
    emit(['crystal-auth://invitations#token=warm']);
    expect(deliver).toHaveBeenCalledWith('/invitations#token=warm');
    expect(error).not.toHaveBeenCalled();
    expect(warn).not.toHaveBeenCalled();
  } finally {
    receiver.dispose();
    error.mockRestore();
    warn.mockRestore();
  }
  expect(stop).toHaveBeenCalledOnce();
});

describe('mailed account links handed to the app', () => {
  it('opens the confirm and reset screens with their token', () => {
    expect(
      nativeLinkTarget('crystal-auth://confirm#token=abc', 'crystal-auth'),
    ).toBe('/auth/confirm?token=abc');
    expect(
      nativeLinkTarget(
        'crystal-auth-dev-s1://reset#token=a%20b',
        'crystal-auth-dev-s1',
      ),
    ).toBe('/auth/reset?token=a+b');
    expect(
      nativeLinkTarget('crystal-auth://invitations#token=x', 'crystal-auth'),
    ).toBe('/invitations#token=x');
  });

  it.each([
    'crystal-auth://confirm?token=x',
    'crystal-auth://confirm/#token=x',
    'crystal-auth://confirm#token=x&next=evil',
    'crystal-auth://confirm#token=',
    'crystal-auth://callback#token=x',
    'other://confirm#token=x',
    `crystal-auth://reset#token=${'x'.repeat(257)}`,
  ])('refuses %s', (link) => {
    expect(nativeLinkTarget(link, 'crystal-auth')).toBeNull();
  });

  it('delivers a confirm link through the same receiver as invitations', async () => {
    const deliver = vi.fn();
    const receiver = receiveNativeInvitations({
      scheme: 'crystal-auth',
      target: nativeLinkTarget,
      getCurrent: async () => ['crystal-auth://confirm#token=cold'],
      onOpenUrl: async () => () => undefined,
      deliver,
    });
    await receiver.ready;
    expect(deliver).toHaveBeenCalledWith('/auth/confirm?token=cold');
    receiver.dispose();
  });
});
