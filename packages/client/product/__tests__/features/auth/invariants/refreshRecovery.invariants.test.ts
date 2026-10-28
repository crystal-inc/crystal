import { fc, it } from '@fast-check/vitest';
import { expect } from 'vitest';
import {
  keepRefreshAttempt,
  readKeptRefresh,
} from '@/features/auth/refreshRecovery';
import { base64Url } from '@/features/auth/pkce';

it.prop([
  fc.string({ minLength: 1, maxLength: 8192 }),
  fc.uint8Array({ minLength: 32, maxLength: 32 }),
])(
  'atomically roundtrips an opaque credential and its exact pending operation',
  (token, bytes) => {
    const attemptId = base64Url(bytes);
    expect(readKeptRefresh(keepRefreshAttempt(token, attemptId))).toEqual({
      token,
      attemptId,
    });
  },
);
