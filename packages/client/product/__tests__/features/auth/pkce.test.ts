import { describe, expect, it } from 'vitest';
import { createPkcePair, pkceChallenge } from '@/features/auth/pkce';

describe('PKCE for provider sign-in', () => {
  it('derives the S256 challenge of the RFC 7636 appendix B vector', async () => {
    await expect(
      pkceChallenge('dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk'),
    ).resolves.toBe('E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM');
  });

  it('makes a 43-character base64url verifier and the challenge that belongs to it', async () => {
    const pair = await createPkcePair();

    expect(pair.verifier).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(pair.challenge).toMatch(/^[A-Za-z0-9_-]{43}$/);
    await expect(pkceChallenge(pair.verifier)).resolves.toBe(pair.challenge);
  });

  it('never makes the same verifier twice', async () => {
    const verifiers = new Set<string>();
    for (let index = 0; index < 64; index += 1) {
      verifiers.add((await createPkcePair()).verifier);
    }
    expect(verifiers.size).toBe(64);
  });
});
