import { describe, expect, it } from 'vitest';
import corpus from './fixtures/origin-corpus.json';
import {
  authorizeNetworkUrl,
  parseExactNetworkOrigin,
} from '../../src/network/originPolicy';

describe('exact plugin network origin policy', () => {
  it.each(corpus.accepted)(
    'accepts canonical public HTTPS origin %s',
    (origin) => {
      expect(parseExactNetworkOrigin(origin)).toEqual({ ok: true, origin });
    },
  );

  it.each(corpus.rejected)(
    'rejects non-canonical or unsafe origin %s',
    (origin) => {
      expect(parseExactNetworkOrigin(origin)).toMatchObject({ ok: false });
    },
  );

  it('authorizes an exact origin and rejects subdomains, ports and credentials', () => {
    const grants = ['https://api.example.com'];
    expect(
      authorizeNetworkUrl('https://api.example.com/v1?q=1', grants),
    ).toMatchObject({ ok: true });
    expect(
      authorizeNetworkUrl('https://sub.api.example.com/v1', grants),
    ).toMatchObject({ ok: false });
    expect(
      authorizeNetworkUrl('https://api.example.com:8443/v1', grants),
    ).toMatchObject({ ok: false });
    expect(
      authorizeNetworkUrl('https://user:pw@api.example.com/v1', grants),
    ).toMatchObject({ ok: false });
  });
});
