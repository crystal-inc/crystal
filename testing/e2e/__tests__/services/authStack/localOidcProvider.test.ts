import assert from 'node:assert/strict';
import {
  createHash,
  createPublicKey,
  verify,
  type webcrypto,
} from 'node:crypto';
import test from 'node:test';
import { startLocalOidcProvider } from '../../../services/authStack/localOidcProvider.ts';

test('local provider binds its one-use authorization code to exact callback, client, nonce and S256 PKCE', async () => {
  const fixture = await startLocalOidcProvider({
    redirectUri: 'http://localhost:3021/auth/oidc/local/callback',
  });
  try {
    const verifier = 'e2e-verifier-'.repeat(8);
    const authorize = new URL(`${fixture.issuer}/authorize`);
    for (const [key, value] of Object.entries({
      client_id: fixture.clientId,
      redirect_uri: fixture.redirectUri,
      response_type: 'code',
      state: 'opaque-state',
      nonce: 'nonce-value',
      code_challenge_method: 'S256',
      code_challenge: createHash('sha256').update(verifier).digest('base64url'),
    }))
      authorize.searchParams.set(key, value);
    assert.equal((await fetch(authorize)).status, 503);
    fixture.setConfirmedEmail('confirmed@crystal.test');
    assert.throws(
      () => fixture.setConfirmedEmail('other@crystal.test'),
      /cannot be rebound/,
    );
    const wrongRedirect = new URL(authorize);
    wrongRedirect.searchParams.set(
      'redirect_uri',
      'http://localhost:3021/other',
    );
    assert.equal((await fetch(wrongRedirect)).status, 400);
    const consent = await fetch(authorize);
    assert.equal(consent.status, 200);
    assert.equal(
      consent.headers.get('cross-origin-opener-policy'),
      'same-origin-allow-popups',
    );
    const html = await consent.text();
    const action = /action="([^" ]+)"/.exec(html)?.[1];
    assert.ok(action);
    const approved = await fetch(`${fixture.issuer}${action}`, {
      method: 'POST',
      redirect: 'manual',
    });
    assert.equal(approved.status, 303);
    const returned = new URL(approved.headers.get('location')!);
    assert.equal(returned.searchParams.get('state'), 'opaque-state');
    const form = new URLSearchParams({
      grant_type: 'authorization_code',
      code: returned.searchParams.get('code')!,
      client_id: fixture.clientId,
      redirect_uri: fixture.redirectUri,
      code_verifier: verifier,
    });
    const wrong = new URLSearchParams(form);
    wrong.set('code_verifier', 'wrong');
    assert.equal(
      (await fetch(`${fixture.issuer}/token`, { method: 'POST', body: wrong }))
        .status,
      400,
    );
    const token = await fetch(`${fixture.issuer}/token`, {
      method: 'POST',
      body: form,
    });
    assert.equal(token.status, 200);
    const { id_token } = (await token.json()) as { id_token: string };
    const [header, payload, signature] = id_token.split('.');
    const claims = JSON.parse(
      Buffer.from(payload!, 'base64url').toString(),
    ) as Record<string, unknown>;
    assert.equal(claims.email, 'confirmed@crystal.test');
    assert.equal(claims.email_verified, true);
    assert.equal(claims.nonce, 'nonce-value');
    const jwks = (await (await fetch(`${fixture.issuer}/jwks`)).json()) as {
      keys: webcrypto.JsonWebKey[];
    };
    assert.ok(
      verify(
        'RSA-SHA256',
        Buffer.from(`${header}.${payload}`),
        createPublicKey({ key: jwks.keys[0]!, format: 'jwk' }),
        Buffer.from(signature!, 'base64url'),
      ),
    );
    assert.equal(
      (await fetch(`${fixture.issuer}/token`, { method: 'POST', body: form }))
        .status,
      400,
    );
  } finally {
    await fixture.close();
  }
});

for (const coop of ['same-origin', 'same-origin-allow-popups'] as const)
  test(`local provider serves real immutable ${coop} policy`, async () => {
    const fixture = await startLocalOidcProvider({
      redirectUri: 'http://localhost:3021/auth/oidc/local/callback',
      coop,
    });
    try {
      const response = await fetch(
        `${fixture.issuer}/.well-known/openid-configuration`,
      );
      assert.equal(response.status, 200);
      assert.equal(response.headers.get('cross-origin-opener-policy'), coop);
      assert.equal((await response.json()).issuer, fixture.issuer);
    } finally {
      await fixture.close();
    }
  });
