import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { connect, type Socket } from 'node:net';
import { createHash } from 'node:crypto';
import test from 'node:test';
import {
  startDocumentTransportFaultProxy,
  fingerprintDocumentCredential,
} from '../../../services/authStack/documentTransportFaultProxy.ts';

const listen = async (server: ReturnType<typeof createServer>) =>
  new Promise<number>((resolve) =>
    server.listen(0, '127.0.0.1', () =>
      resolve((server.address() as { port: number }).port),
    ),
  );
const frame = (value: unknown) => {
  const payload = Buffer.from(JSON.stringify(value));
  assert.ok(payload.length < 126);
  const mask = Buffer.from([1, 2, 3, 4]);
  return Buffer.concat([
    Buffer.from([0x81, 0x80 | payload.length]),
    mask,
    Buffer.from(payload.map((b, i) => b ^ mask[i % 4]!)),
  ]);
};
async function socket(
  port: number,
  cookie: string,
  documentId: string,
  carrier: 'cookie' | 'bearer' = 'cookie',
) {
  const sock = connect(port, 'localhost');
  await new Promise<void>((r, j) => {
    sock.once('connect', r);
    sock.once('error', j);
  });
  const response = new Promise<void>((r, j) => {
    sock.once('data', (data) =>
      data.toString().startsWith('HTTP/1.1 101')
        ? r()
        : j(new Error('upgrade rejected')),
    );
    sock.once('error', j);
  });
  sock.write(
    `GET /realtime/workspace HTTP/1.1\r\nHost: localhost:${port}\r\nOrigin: ${carrier === 'cookie' ? 'http://localhost:4173' : 'tauri://localhost'}\r\n${carrier === 'cookie' ? `Cookie: crystal_access_token=${cookie}\r\n` : ''}Connection: Upgrade\r\nUpgrade: websocket\r\nSec-WebSocket-Version: 13\r\nSec-WebSocket-Key: dGVhbXNzb2NrZXQxMjM0NQ==\r\nSec-WebSocket-Protocol: ${carrier === 'cookie' ? 'crystal-workspace-v2, csrf-test' : `crystal-workspace-bearer-v2, ${cookie}`} \r\n\r\n`,
  );
  await response;
  const echoed = new Promise<void>((r) => sock.once('data', () => r()));
  sock.write(frame({ kind: 'hello', documentId, roomId: documentId }));
  await echoed;
  return sock;
}
test('run-owned fault retires actual selected writer and preserves unchanged public Host, duplicate cookies, streaming and another credential', async () => {
  const sockets = new Set<Socket>();
  let originalHost: string | undefined;
  const backend = createServer((req, res) => {
    originalHost = req.headers.host;
    res.setHeader('Set-Cookie', ['first=1; HttpOnly', 'second=2; HttpOnly']);
    req.pipe(res);
  });
  backend.on('upgrade', (req, sock, head) => {
    sockets.add(sock as Socket);
    sock.on('close', () => sockets.delete(sock as Socket));
    const accept = createHash('sha1')
      .update(
        `${req.headers['sec-websocket-key']}258EAFA5-E914-47DA-95CA-C5AB0DC85B11`,
      )
      .digest('base64');
    sock.write(
      `HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${accept}\r\nSec-WebSocket-Protocol: ${String(req.headers['sec-websocket-protocol']).split(',')[0]}\r\n\r\n`,
    );
    sock.on('data', (data) => sock.write(data));
    if (head.length) sock.write(head);
  });
  const backendPort = await listen(backend);
  const proxy = await startDocumentTransportFaultProxy({
    publicPort: 0,
    backendOrigin: `http://127.0.0.1:${backendPort}`,
    webOrigin: 'http://localhost:4173',
  });
  try {
    const bytes = Buffer.from([0, 1, 2, 255, 13, 10]);
    const response = await fetch(`${proxy.apiOrigin}/rpc/echo`, {
      method: 'POST',
      body: bytes,
    });
    assert.deepEqual(Buffer.from(await response.arrayBuffer()), bytes);
    assert.deepEqual(response.headers.getSetCookie(), [
      'first=1; HttpOnly',
      'second=2; HttpOnly',
    ]);
    assert.equal(originalHost, new URL(proxy.apiOrigin).host);
    const selected = await socket(
      proxy.publicPort,
      'actor-one',
      'document-one',
    );
    const other = await socket(proxy.publicPort, 'actor-two', 'document-one');
    const control = async (path: string, body: unknown) =>
      fetch(`${proxy.controlOrigin}/${path}`, {
        method: 'POST',
        headers: {
          'x-crystal-e2e-fault-key': proxy.capabilityKey,
          'content-type': 'application/json',
        },
        body: JSON.stringify(body),
      });
    assert.equal(
      (
        await control('activate', {
          documentId: 'missing',
          fingerprint: fingerprintDocumentCredential(
            proxy.capabilityKey,
            'actor-one',
          ),
          carrier: 'cookie',
          origin: 'http://localhost:4173',
        })
      ).status,
      409,
    );
    assert.equal(
      (
        await control('activate', {
          documentId: 'document-one',
          fingerprint: fingerprintDocumentCredential(
            proxy.capabilityKey,
            'actor-one',
          ),
          carrier: 'cookie',
          origin: 'http://localhost:4173',
          extra: true,
        })
      ).status,
      400,
    );
    const closed = new Promise<void>((r) => selected.once('close', () => r()));
    const activated = await control('activate', {
      documentId: 'document-one',
      fingerprint: fingerprintDocumentCredential(
        proxy.capabilityKey,
        'actor-one',
      ),
      carrier: 'cookie',
      origin: 'http://localhost:4173',
    });
    assert.equal(
      activated.status,
      200,
      'positive acquired actual writer must admit a bounded fault',
    );
    const { lease } = (await activated.json()) as { lease: string };
    await closed;
    assert.equal((await control('status', { lease })).status, 200);
    assert.equal(
      (
        await fetch(`${proxy.controlOrigin}/status`, {
          method: 'POST',
          headers: {
            Origin: 'http://localhost:4173',
            'x-crystal-e2e-fault-key': proxy.capabilityKey,
          },
          body: JSON.stringify({ lease }),
        })
      ).status,
      403,
    );
    assert.equal(
      (
        await fetch(`${proxy.controlOrigin}/status`, {
          method: 'POST',
          body: JSON.stringify({ lease }),
        })
      ).status,
      403,
    );
    await assert.rejects(
      socket(proxy.publicPort, 'actor-one', 'document-one'),
      /upgrade rejected/,
    );
    assert.equal(other.destroyed, false);
    const blocked = await fetch(
      `${proxy.apiOrigin}/rpc/documents/document-one/updates/commit`,
      {
        method: 'POST',
        headers: { cookie: 'crystal_access_token=actor-one' },
        body: 'real bytes',
      },
    );
    assert.equal(blocked.status, 503);
    assert.equal(
      (
        await fetch(`${proxy.apiOrigin}/auth/session`, {
          headers: { cookie: 'crystal_access_token=actor-one' },
        })
      ).status,
      200,
    );
    assert.equal(
      (
        await fetch(
          `${proxy.apiOrigin}/rpc/documents/document-one/updates/commit`,
          {
            method: 'POST',
            headers: { cookie: 'crystal_access_token=actor-two' },
            body: 'other bytes',
          },
        )
      ).status,
      200,
    );
    assert.equal((await control('restore', { lease: 'foreign' })).status, 409);
    assert.equal((await control('restore', { lease })).status, 200);
    assert.equal(
      (
        await fetch(
          `${proxy.apiOrigin}/rpc/documents/document-one/updates/commit`,
          {
            method: 'POST',
            headers: { cookie: 'crystal_access_token=actor-one' },
            body: 'restored bytes',
          },
        )
      ).status,
      200,
    );
    other.destroy();
    const native = await socket(
      proxy.publicPort,
      'opaque-native-credential',
      'document-native',
      'bearer',
    );
    const nativeClosed = new Promise<void>((r) =>
      native.once('close', () => r()),
    );
    const nativeFault = await control('activate', {
      documentId: 'document-native',
      fingerprint: fingerprintDocumentCredential(
        proxy.capabilityKey,
        'opaque-native-credential',
      ),
      carrier: 'bearer',
      origin: 'tauri://localhost',
    });
    assert.equal(nativeFault.status, 200);
    const nativeLease = (await nativeFault.json()).lease;
    await nativeClosed;
    assert.equal(
      (
        await fetch(
          `${proxy.apiOrigin}/rpc/documents/document-native/updates/commit`,
          {
            method: 'POST',
            headers: {
              Origin: 'tauri://localhost',
              Authorization: 'Bearer opaque-native-credential',
            },
            body: 'native publication',
          },
        )
      ).status,
      503,
    );
    assert.equal(
      (
        await fetch(
          `${proxy.apiOrigin}/rpc/documents/document-native/updates/commit`,
          {
            method: 'POST',
            headers: {
              Origin: 'tauri://localhost',
              Authorization: 'Bearer new-native-session',
            },
            body: 'new session publication',
          },
        )
      ).status,
      200,
    );
    assert.equal(
      (await control('restore', { lease: nativeLease })).status,
      200,
    );
  } finally {
    await proxy.stop();
    for (const sock of sockets) sock.destroy();
    await new Promise<void>((r) => backend.close(() => r()));
  }
});

const nativePolicy =
  "default-src 'none'; script-src 'nonce-actual'; script-src-elem 'nonce-actual'; style-src 'unsafe-inline'; frame-ancestors 'none'";
const nativeBody =
  '<h1 id="page-title">Continue in Crystal</h1><script nonce="actual">window.unsafe=true</script><a id="open-crystal" href="crystal-auth://callback?code=fixture-only">Open Crystal</a>';
async function handoffFixture(nativeHandoff = true) {
  let requests = 0;
  let host: string | undefined;
  let incomingCookie: string | undefined;
  let delay: (() => void) | undefined;
  let entered!: () => void;
  const admitted = new Promise<void>((resolve) => {
    entered = resolve;
  });
  let policy = nativePolicy;
  let status = 200;
  let contentType = 'text/html; charset=utf-8';
  let policyHeader = 'Content-Security-Policy';
  const backend = createServer((req, res) => {
    requests++;
    host = req.headers.host;
    incomingCookie = req.headers.cookie;
    const send = () => {
      res.writeHead(status, 'Actual upstream handoff', [
        'Content-Type',
        contentType,
        policyHeader,
        policy,
        'Set-Cookie',
        'crystal_oidc_nonce=; Max-Age=0; HttpOnly',
        'Set-Cookie',
        'crystal_oidc_verifier=; Max-Age=0; HttpOnly',
        'Cache-Control',
        'no-store',
        'X-Upstream',
        'unchanged',
      ]);
      res.write(nativeBody.slice(0, 31));
      res.end(nativeBody.slice(31));
    };
    if (req.url?.includes('delayed')) {
      delay = send;
      entered();
    } else send();
  });
  const port = await listen(backend);
  const proxy = await startDocumentTransportFaultProxy({
    publicPort: 0,
    backendOrigin: `http://127.0.0.1:${port}`,
    webOrigin: 'http://localhost:4173',
    nativeHandoff,
  });
  const control = async (path: string, body: unknown) =>
    fetch(`${proxy.controlOrigin}/handoff/${path}`, {
      method: 'POST',
      headers: {
        'x-crystal-e2e-fault-key': proxy.capabilityKey,
        'content-type': 'application/json',
      },
      body: JSON.stringify(body),
    });
  const arm = async (nonce = 'own-nonce', verifier = 'own-verifier') => {
    const response = await control('activate', {
      nonceFingerprint: fingerprintDocumentCredential(
        proxy.capabilityKey,
        nonce,
      ),
      verifierFingerprint: fingerprintDocumentCredential(
        proxy.capabilityKey,
        verifier,
      ),
    });
    assert.equal(response.status, 200);
    return (await response.json()).lease as string;
  };
  const callback = (
    cookie = 'crystal_oidc_nonce=own-nonce; crystal_oidc_verifier=own-verifier',
    query = '',
  ) =>
    fetch(`${proxy.apiOrigin}/auth/oidc/local/callback${query}`, {
      headers: { Cookie: cookie },
    });
  return {
    proxy,
    control,
    arm,
    callback,
    admitted,
    release: () => delay?.(),
    setPolicy: (value: string) => {
      policy = value;
    },
    setShape: (shape: {
      status?: number;
      contentType?: string;
      policyHeader?: string;
    }) => {
      status = shape.status ?? 200;
      contentType = shape.contentType ?? 'text/html; charset=utf-8';
      policyHeader = shape.policyHeader ?? 'Content-Security-Policy';
    },
    observed: () => ({ requests, host, incomingCookie }),
    stop: async () => {
      await proxy.stop();
      backend.closeAllConnections();
      await new Promise<void>((resolve) => backend.close(() => resolve()));
    },
  };
}

test('native handoff exact tuple retains one upstream exchange, original stream/status/cookies and only tightens effective script policy', async () => {
  const f = await handoffFixture();
  try {
    const preflight = await f.control('preflight', {});
    assert.equal(preflight.status, 200);
    const benign = await fetch((await preflight.json()).url);
    assert.equal(benign.status, 200);
    assert.match(
      benign.headers.get('content-security-policy')!,
      /script-src 'none'/,
    );
    assert.match(await benign.text(), /nonce="task19preflight"/);
    const lease = await f.arm('own%nonce', 'own/verifier');
    const response = await f.callback(
      'crystal_oidc_nonce=own%25nonce; crystal_oidc_verifier=own%2Fverifier',
      '?state=opaque-upstream-only',
    );
    assert.equal(response.status, 200);
    assert.equal(response.statusText, 'Actual upstream handoff');
    assert.equal(await response.text(), nativeBody);
    assert.deepEqual(response.headers.getSetCookie(), [
      'crystal_oidc_nonce=; Max-Age=0; HttpOnly',
      'crystal_oidc_verifier=; Max-Age=0; HttpOnly',
    ]);
    assert.equal(
      response.headers.get('content-security-policy'),
      "default-src 'none'; script-src 'none'; script-src-elem 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'",
    );
    assert.equal(response.headers.get('x-upstream'), 'unchanged');
    assert.deepEqual(f.observed(), {
      requests: 1,
      host: new URL(f.proxy.apiOrigin).host,
      incomingCookie:
        'crystal_oidc_nonce=own%25nonce; crystal_oidc_verifier=own%2Fverifier',
    });
    await assert.rejects(
      f.callback(
        'crystal_oidc_nonce=own%25nonce; crystal_oidc_verifier=own%2Fverifier',
      ),
    );
    assert.equal(
      f.observed().requests,
      1,
      'consumed owned tuple cannot forward an automatic opener',
    );
    const foreign = await f.callback(
      'crystal_oidc_nonce=foreign; crystal_oidc_verifier=foreign',
    );
    assert.equal(foreign.headers.get('content-security-policy'), nativePolicy);
    assert.equal(await foreign.text(), nativeBody);
    assert.equal((await f.control('retire', { lease })).status, 200);
    assert.equal((await f.control('browser-closed', { lease })).status, 200);
  } finally {
    await f.stop();
  }
  const defaultFixture = await handoffFixture(false);
  try {
    assert.equal((await defaultFixture.control('preflight', {})).status, 404);
    const response = await defaultFixture.callback();
    assert.equal(response.headers.get('content-security-policy'), nativePolicy);
    assert.equal(await response.text(), nativeBody);
  } finally {
    await defaultFixture.stop();
  }
});

test('delayed expired owned response closes before headers, tombstones replay, and old cleanup cannot remove a newer tuple', async (t) => {
  const f = await handoffFixture();
  try {
    const oldLease = await f.arm();
    const delayed = f.callback(undefined, '?delayed=1');
    const rejected = assert.rejects(delayed);
    await f.admitted;
    const now = Date.now();
    t.mock.method(Date, 'now', () => now + 31_000);
    f.release();
    await rejected;
    await assert.rejects(f.callback());
    assert.equal(f.observed().requests, 1);
    t.mock.restoreAll();
    const newLease = await f.arm('new-nonce', 'new-verifier');
    assert.equal((await f.control('retire', { lease: oldLease })).status, 200);
    await assert.rejects(f.callback());
    const fresh = await f.callback(
      'crystal_oidc_nonce=new-nonce; crystal_oidc_verifier=new-verifier',
    );
    assert.equal(fresh.status, 200);
    assert.match(
      fresh.headers.get('content-security-policy')!,
      /script-src 'none'/,
    );
    await fresh.text();
    assert.equal((await f.control('retire', { lease: newLease })).status, 200);
    await assert.rejects(
      f.callback(
        'crystal_oidc_nonce=new-nonce; crystal_oidc_verifier=new-verifier',
      ),
    );
    assert.equal((await f.control('retire', { lease: 'foreign' })).status, 409);
  } finally {
    t.mock.restoreAll();
    await f.stop();
  }
});

test('owned attr-only/report-only unsafe handoff fails closed; duplicate and single-decoded cookie matching stay exact', async () => {
  const f = await handoffFixture();
  try {
    await f.arm();
    f.setPolicy("default-src 'none'; script-src-attr 'none'");
    await assert.rejects(f.callback());
    await assert.rejects(f.callback());
    assert.equal(f.observed().requests, 1);
    const lease = await f.arm('new', 'new');
    f.setPolicy(nativePolicy);
    const duplicate = await f.callback(
      'crystal_oidc_nonce=new; crystal_oidc_nonce=new; crystal_oidc_verifier=new',
    );
    assert.equal(
      duplicate.headers.get('content-security-policy'),
      nativePolicy,
    );
    await duplicate.text();
    const doubleEncoded = await f.callback(
      'crystal_oidc_nonce=%256Eew; crystal_oidc_verifier=new',
    );
    assert.equal(
      doubleEncoded.headers.get('content-security-policy'),
      nativePolicy,
    );
    await doubleEncoded.text();
    const correct = await f.callback(
      'crystal_oidc_nonce=%6Eew; crystal_oidc_verifier=new',
    );
    assert.match(
      correct.headers.get('content-security-policy')!,
      /script-src 'none'/,
    );
    await correct.text();
    assert.equal((await f.control('retire', { lease })).status, 200);
  } finally {
    await f.stop();
  }
});

for (const shape of [
  { status: 302 },
  { contentType: 'application/json' },
  { policyHeader: 'Content-Security-Policy-Report-Only' },
])
  test(`owned handoff unsafe response shape ${Object.keys(shape)[0]} never releases automatic-opener bytes`, async () => {
    const f = await handoffFixture();
    try {
      await f.arm();
      f.setShape(shape);
      await assert.rejects(f.callback());
      await assert.rejects(f.callback());
      assert.equal(f.observed().requests, 1);
    } finally {
      await f.stop();
    }
  });
test('partial owned control disconnect and delayed upstream stop clean exact sockets without enabling tuples', async () => {
  const f = await handoffFixture();
  try {
    const control = new URL(f.proxy.controlOrigin);
    const socket = connect(Number(control.port), control.hostname);
    await new Promise<void>((resolve) => socket.once('connect', resolve));
    socket.write(
      `POST /handoff/activate HTTP/1.1\r\nHost: ${control.host}\r\nX-Crystal-E2E-Fault-Key: ${f.proxy.capabilityKey}\r\nContent-Type: application/json\r\nContent-Length: 999\r\n\r\n{`,
    );
    socket.destroy();
    assert.equal((await f.control('preflight', {})).status, 200);
    await f.arm();
    const rejected = assert.rejects(f.callback(undefined, '?delayed=1'));
    await f.admitted;
    await f.proxy.stop();
    await rejected;
    await f.proxy.stop();
  } finally {
    await f.stop();
  }
});
