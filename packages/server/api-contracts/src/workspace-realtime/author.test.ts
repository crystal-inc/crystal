import { describe, expect, it } from 'vitest';
import {
  decodeAuthorHeader,
  encodeAuthorHeader,
  RealtimeAuthorSchema,
  USER_AUTHOR,
} from './author';

describe('realtime author', () => {
  it('round-trips an agent author through the header encoding', () => {
    const author = { kind: 'agent' as const, runId: 'run-1', onBehalfOf: 'user-1' };
    expect(decodeAuthorHeader(encodeAuthorHeader(author))).toEqual(author);
    expect(encodeAuthorHeader(author)).toMatch(/^[A-Za-z0-9_-]+$/);
  });

  it('treats a missing or malformed header as a user author', () => {
    expect(decodeAuthorHeader(null)).toEqual(USER_AUTHOR);
    expect(decodeAuthorHeader('!!!')).toEqual(USER_AUTHOR);
    expect(decodeAuthorHeader(btoa('{"kind":"robot"}'))).toEqual(USER_AUTHOR);
  });

  it('rejects an agent author without onBehalfOf', () => {
    expect(RealtimeAuthorSchema.safeParse({ kind: 'agent', runId: 'r' }).success).toBe(false);
  });
});
