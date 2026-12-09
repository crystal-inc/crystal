import { describe, expect, it } from 'vitest';
import {
  decodeAuthorHeader,
  encodeAuthorHeader,
  RealtimeAuthorSchema,
  USER_AUTHOR,
} from './author';

/** Unpadded base64url, independent of the module's own encoder. */
function base64Url(text: string): string {
  return btoa(text)
    .replaceAll('+', '-')
    .replaceAll('/', '_')
    .replace(/=+$/u, '');
}

describe('realtime author', () => {
  it('round-trips an agent author through the header encoding', () => {
    const author = {
      kind: 'agent' as const,
      runId: 'run-1',
      onBehalfOf: 'user-1',
    };
    expect(decodeAuthorHeader(encodeAuthorHeader(author))).toEqual(author);
    expect(encodeAuthorHeader(author)).toMatch(/^[A-Za-z0-9_-]+$/);
  });

  it('decodes an independently encoded agent author', () => {
    const author = { kind: 'agent', runId: 'run-1', onBehalfOf: 'user-1' };
    expect(decodeAuthorHeader(base64Url(JSON.stringify(author)))).toEqual(
      author,
    );
  });

  it('treats a missing or unreadable header as a user author', () => {
    expect(decodeAuthorHeader(null)).toEqual(USER_AUTHOR);
    expect(decodeAuthorHeader('!!!')).toEqual(USER_AUTHOR);
    // Padded base64 is outside the accepted unpadded base64url form.
    expect(decodeAuthorHeader(btoa('{"kind":"user"}'))).toEqual(USER_AUTHOR);
  });

  it('treats valid base64url that is not JSON as a user author', () => {
    expect(decodeAuthorHeader(base64Url('not json'))).toEqual(USER_AUTHOR);
  });

  it('treats valid base64url JSON that is not an author as a user author', () => {
    expect(decodeAuthorHeader(base64Url('{"kind":"robot"}'))).toEqual(
      USER_AUTHOR,
    );
    expect(
      decodeAuthorHeader(
        base64Url(
          JSON.stringify({
            kind: 'agent',
            runId: 'r',
            onBehalfOf: 'u',
            extra: true,
          }),
        ),
      ),
    ).toEqual(USER_AUTHOR);
  });

  it('rejects an agent author without onBehalfOf', () => {
    expect(
      RealtimeAuthorSchema.safeParse({ kind: 'agent', runId: 'r' }).success,
    ).toBe(false);
  });
});
