import { expect, it, vi } from 'vitest';
import { createNativeLocalLibrary } from '../../src/host/local-library/nativeLocalLibrary';
const identity = {
  version: 1 as const,
  accountId: 'account-a',
  libraryId: 'library-a',
  verifiedAt: 123,
};
it('remember requires an existing verified native handle and sends no caller identity as proof', async () => {
  const invoke = vi.fn(async (command: string) => {
    if (command === 'local_library_open')
      return {
        handleId: 'opaque-native',
        accountId: 'account-a',
        libraryId: 'library-a',
      };
    if (command === 'local_library_remember_identity') return identity;
  });
  const host = createNativeLocalLibrary({ invoke });
  await expect(host.identity.remember(identity)).rejects.toThrow();
  await host.verifyAccount({
    accountId: 'account-a',
    authorization: { authorization: 'Bearer opaque' },
    epoch: 'epoch-a',
  });
  const handle = await host.open('account-a');
  await host.identity.remember(identity);
  expect(invoke).toHaveBeenCalledWith('local_library_remember_identity', {
    handleId: 'opaque-native',
  });
  await handle.close();
});
it('late offline read cannot revive identity after forget', async () => {
  let finish!: (value: unknown) => void;
  const invoke = vi.fn(async (command: string) =>
    command === 'local_library_read_identity'
      ? new Promise((resolve) => {
          finish = resolve;
        })
      : undefined,
  );
  const host = createNativeLocalLibrary({ invoke });
  const reading = host.identity.read();
  await host.identity.forget();
  finish(identity);
  await expect(reading).rejects.toThrow('RETIRED');
  await expect(host.open('account-a')).rejects.toThrow('UNVERIFIED');
});
it('does not retire a same-account online verification when reading the remembered preference', async () => {
  let release!: (value: unknown) => void;
  let calls = 0;
  const invoke = vi.fn(async (command: string) => {
    if (command === 'local_library_verify_account' && ++calls > 1)
      return new Promise((resolve) => {
        release = resolve;
      });
    if (command === 'local_library_read_identity') return identity;
  });
  const host = createNativeLocalLibrary({ invoke });
  await host.verifyAccount({
    accountId: 'account-a',
    authorization: { authorization: 'Bearer opaque' },
    epoch: 'first',
  });
  const verifying = host.verifyAccount({
    accountId: 'account-a',
    authorization: { authorization: 'Bearer opaque' },
    epoch: 'refresh',
  });
  await host.identity.read();
  release(undefined);
  await expect(verifying).resolves.toBeUndefined();
});
