import { createHash, generateKeyPairSync, randomUUID, sign } from 'node:crypto';
import { createServer } from 'node:http';

export interface LocalOidcProvider {
  readonly issuer: string;
  readonly clientId: string;
  readonly redirectUri: string;
  setConfirmedEmail(email: string): void;
  close(): Promise<void>;
}

/** Loopback-only public-PKCE identity fixture. Caller supplies an actually confirmed per-run address. */
export async function startLocalOidcProvider(input: {
  readonly redirectUri: string;
  readonly coop?: 'same-origin' | 'same-origin-allow-popups';
}): Promise<LocalOidcProvider> {
  const redirect = new URL(input.redirectUri);
  if (
    redirect.protocol !== 'http:' ||
    redirect.hostname !== 'localhost' ||
    redirect.username ||
    redirect.password ||
    redirect.hash
  )
    throw new Error('Local OIDC callback must be exact HTTP localhost');
  let confirmedEmail: string | undefined;
  const validateEmail = (email: string) => {
    if (!/^[^@\s]+@crystal\.test$/.test(email))
      throw new Error(
        'Local OIDC address must be a per-run crystal.test account',
      );
  };
  const { privateKey, publicKey } = generateKeyPairSync('rsa', {
    modulusLength: 2048,
  });
  const clientId = `teams-${randomUUID()}`;
  const kid = randomUUID();
  const jwk = {
    ...publicKey.export({ format: 'jwk' }),
    kid,
    alg: 'RS256',
    use: 'sig',
  };
  type Authorization = {
    nonce: string;
    challenge: string;
    state: string;
    expiresAt: number;
  };
  const consent = new Map<string, Authorization>();
  const codes = new Map<string, Authorization>();
  let issuer = '';
  const server = createServer(async (request, response) => {
    response.setHeader(
      'Cross-Origin-Opener-Policy',
      input.coop ?? 'same-origin-allow-popups',
    );
    response.setHeader('Cache-Control', 'no-store');
    const json = (status: number, body: unknown) => {
      response.writeHead(status, { 'Content-Type': 'application/json' });
      response.end(JSON.stringify(body));
    };
    try {
      const url = new URL(request.url ?? '/', issuer);
      for (const entries of [consent, codes])
        for (const [id, auth] of entries)
          if (auth.expiresAt <= Date.now()) entries.delete(id);
      if (request.method === 'GET' && url.pathname === '/jwks')
        return json(200, { keys: [jwk] });
      if (
        request.method === 'GET' &&
        url.pathname === '/.well-known/openid-configuration'
      )
        return json(200, {
          issuer,
          authorization_endpoint: `${issuer}/authorize`,
          token_endpoint: `${issuer}/token`,
          jwks_uri: `${issuer}/jwks`,
          response_types_supported: ['code'],
          subject_types_supported: ['public'],
          id_token_signing_alg_values_supported: ['RS256'],
          code_challenge_methods_supported: ['S256'],
        });
      if (request.method === 'GET' && url.pathname === '/authorize') {
        const q = url.searchParams;
        if (
          q.get('client_id') !== clientId ||
          q.get('redirect_uri') !== input.redirectUri ||
          q.get('response_type') !== 'code' ||
          q.get('code_challenge_method') !== 'S256' ||
          !/^[A-Za-z0-9_-]{43}$/.test(q.get('code_challenge') ?? '') ||
          !q.get('nonce') ||
          !q.get('state')
        )
          return json(400, { error: 'invalid_request' });
        if (!confirmedEmail)
          return json(503, { error: 'identity_not_confirmed' });
        const ticket = randomUUID();
        consent.set(ticket, {
          nonce: q.get('nonce')!,
          challenge: q.get('code_challenge')!,
          state: q.get('state')!,
          expiresAt: Date.now() + 300_000,
        });
        response.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
        return response.end(
          `<!doctype html><html><head><title>Local Crystal identity</title></head><body><main aria-label="Local identity consent"><h1>Local Crystal identity</h1><form method="post" action="/approve?ticket=${ticket}"><button type="submit">Continue to Crystal</button></form></main></body></html>`,
        );
      }
      if (request.method === 'POST' && url.pathname === '/approve') {
        const ticket = url.searchParams.get('ticket') ?? '';
        const auth = consent.get(ticket);
        consent.delete(ticket);
        if (!auth) return json(400, { error: 'invalid_request' });
        const code = randomUUID();
        codes.set(code, auth);
        const target = new URL(input.redirectUri);
        target.searchParams.set('code', code);
        target.searchParams.set('state', auth.state);
        response.writeHead(303, { Location: target.toString() });
        return response.end();
      }
      if (request.method === 'POST' && url.pathname === '/token') {
        let body = '';
        for await (const chunk of request) {
          body += String(chunk);
          if (body.length > 16_384)
            return json(413, { error: 'invalid_request' });
        }
        const form = new URLSearchParams(body);
        const code = form.get('code') ?? '';
        const auth = codes.get(code);
        if (
          !auth ||
          form.get('grant_type') !== 'authorization_code' ||
          form.get('client_id') !== clientId ||
          form.get('redirect_uri') !== input.redirectUri ||
          createHash('sha256')
            .update(form.get('code_verifier') ?? '')
            .digest('base64url') !== auth.challenge
        )
          return json(400, { error: 'invalid_grant' });
        codes.delete(code);
        const now = Math.floor(Date.now() / 1000);
        const encode = (value: unknown) =>
          Buffer.from(JSON.stringify(value)).toString('base64url');
        const unsigned = `${encode({ alg: 'RS256', kid, typ: 'JWT' })}.${encode({ iss: issuer, aud: clientId, sub: confirmedEmail, nonce: auth.nonce, iat: now, exp: now + 300, email: confirmedEmail, email_verified: true, name: 'Teams local identity' })}`;
        return json(200, {
          access_token: randomUUID(),
          token_type: 'Bearer',
          expires_in: 300,
          id_token: `${unsigned}.${sign('RSA-SHA256', Buffer.from(unsigned), privateKey).toString('base64url')}`,
        });
      }
      return json(404, { error: 'not_found' });
    } catch {
      json(500, { error: 'fixture_error' });
    }
  });
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  const address = server.address();
  if (!address || typeof address === 'string')
    throw new Error('Local OIDC did not bind');
  issuer = `http://localhost:${address.port}`;
  return {
    issuer,
    clientId,
    redirectUri: input.redirectUri,
    setConfirmedEmail: (email: string) => {
      if (confirmedEmail)
        throw new Error('Local OIDC confirmed identity cannot be rebound');
      validateEmail(email);
      confirmedEmail = email;
    },
    close: async () => {
      consent.clear();
      codes.clear();
      server.closeAllConnections();
      await new Promise<void>((resolve, reject) =>
        server.close((error) => (error ? reject(error) : resolve())),
      );
    },
  };
}
