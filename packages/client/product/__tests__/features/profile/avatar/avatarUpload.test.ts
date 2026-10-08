import { ORPCError } from '@orpc/client';
import { expect, it } from 'vitest';
import type { AvatarOperationStatus, Profile } from '@repo/api-contracts';
import {
  uploadAvatar,
  type AvatarAttempt,
} from '@/features/profile/avatar/avatarUpload';

const operationId = '648ea90c-59c5-41ef-b7c1-2e4816a4a8db';
const profile: Profile = {
  email: 'a@example.test',
  displayName: 'Ada',
  bio: null,
  locale: 'en',
  timezone: null,
  avatarUrl: null,
  managedAvatarId: operationId,
};
function harness() {
  let state: AvatarOperationStatus = { state: 'pending' },
    prepared = 0,
    transferred = 0,
    lostResponse = false,
    failTransfer = false;
  const attempt: AvatarAttempt = {
    operationId,
    bytes: new Uint8Array([1, 2, 3]),
    sha256: 'a'.repeat(64),
    crop: { x: 0, y: 0, width: 100, height: 100 },
  };
  const deps = {
    api: {
      async prepare() {
        prepared++;
        return {
          operationId,
          uploadId: 'staged-1',
          url: '/rpc/uploads/staged-1',
          capabilities: {
            maxBodyBytes: 8,
            creationWithUpload: true,
            maxImageBytes: 10 * 1024 * 1024,
          },
        };
      },
      async status() {
        return state;
      },
      async finalize() {
        state = { state: 'published', profile };
        if (lostResponse) throw Error('response lost');
        return state;
      },
      async cancel() {
        state = { state: 'cancelled' };
        return state;
      },
    },
    async upload() {
      if (failTransfer) {
        failTransfer = false;
        throw Error('transfer lost');
      }
      transferred++;
    },
    async getAuthorization() {
      return {
        credentials: 'include' as const,
        headers: {},
        credential: 'test',
      };
    },
    apiBaseUrl: 'https://api.test',
  };
  return {
    attempt,
    deps,
    counts: () => ({ prepared, transferred }),
    loseResponse: () => {
      lostResponse = true;
    },
    failTransfer: () => {
      failTransfer = true;
    },
    cancel: () => {
      state = { state: 'cancelled' };
    },
  };
}
it('reconciles a lost response and avoids another source transfer on replay', async () => {
  const h = harness();
  h.loseResponse();
  expect(
    await uploadAvatar(h.attempt, h.deps, new AbortController().signal),
  ).toMatchObject({
    state: 'published',
    profile: { managedAvatarId: operationId },
  });
  expect(
    await uploadAvatar(h.attempt, h.deps, new AbortController().signal),
  ).toMatchObject({ state: 'published' });
  expect(h.counts()).toEqual({ prepared: 1, transferred: 1 });
});
it('reuses a ticket after interrupted transfer and refuses a cancelled operation', async () => {
  const h = harness();
  h.failTransfer();
  await expect(
    uploadAvatar(h.attempt, h.deps, new AbortController().signal),
  ).rejects.toThrow('transfer lost');
  expect(
    await uploadAvatar(h.attempt, h.deps, new AbortController().signal),
  ).toMatchObject({ state: 'published' });
  expect(h.counts()).toEqual({ prepared: 1, transferred: 1 });
  h.cancel();
  await expect(
    uploadAvatar(h.attempt, h.deps, new AbortController().signal),
  ).rejects.toThrow();
});
it('never sends credentials through a ticket outside the API upload path', async () => {
  const h = harness();
  h.deps.api.prepare = async () => ({
    operationId,
    uploadId: 'staged-1',
    url: 'https://attacker.test/upload',
    capabilities: {
      maxBodyBytes: 8,
      creationWithUpload: true,
      maxImageBytes: 10 * 1024 * 1024,
    },
  });
  await expect(
    uploadAvatar(h.attempt, h.deps, new AbortController().signal),
  ).rejects.toThrow();
  expect(h.counts().transferred).toBe(0);
});
it('does not turn a known server validation failure into a second upload', async () => {
  const h = harness();
  h.deps.api.finalize = async () => {
    throw new ORPCError('IMAGE_INVALID', { status: 400 });
  };
  await expect(
    uploadAvatar(h.attempt, h.deps, new AbortController().signal),
  ).rejects.toMatchObject({ code: 'IMAGE_INVALID' });
  expect(h.counts()).toEqual({ prepared: 1, transferred: 1 });
});
