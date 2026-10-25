import {
  createHmac,
  randomBytes,
  randomUUID,
  timingSafeEqual,
} from 'node:crypto';
import {
  createServer,
  request,
  type IncomingMessage,
  type Server,
  type ServerResponse,
} from 'node:http';
import { type Socket } from 'node:net';

export const DOCUMENT_FAULT_ORIGIN_ENV = 'CRYSTAL_E2E_DOCUMENT_FAULT_ORIGIN';
export const DOCUMENT_FAULT_KEY_ENV = 'CRYSTAL_E2E_DOCUMENT_FAULT_KEY';
export function fingerprintDocumentCredential(
  key: string,
  credential: string,
): string {
  return createHmac('sha256', key).update(credential).digest('hex');
}

export interface TeamsTransportHeader {
  name: string;
  value: { type: 'string' | 'base64'; value: string };
}
/** Only effective, already-enforced script directives change. Duplicate headers retain order. */
export function blockTeamsHandoffScripts(
  headers: readonly TeamsTransportHeader[],
): TeamsTransportHeader[] {
  let operative = 0;
  const result = headers.map((header) => {
    if (header.name.toLowerCase() !== 'content-security-policy') return header;
    if (header.value.type !== 'string')
      throw new Error('Actual handoff CSP must be a string');
    const value = header.value.value.replace(
      /(^|;)(\s*script-src(?:-elem|-attr)?\s+)[^;]+/gi,
      (_match, prefix: string, directive: string) => {
        if (!/script-src-attr/i.test(directive)) operative++;
        return `${prefix}${directive}'none'`;
      },
    );
    return { ...header, value: { type: 'string' as const, value } };
  });
  if (operative === 0)
    throw new Error(
      'Actual handoff has no effective enforced script-element directive',
    );
  return result;
}
interface HandoffLease {
  lease: string;
  tuple: string;
  expiresAt: number;
  state: 'live' | 'inflight' | 'consumed' | 'retired';
}
function handoffTuple(req: IncomingMessage, key: string): string | undefined {
  const headers = rawHeader(req, 'cookie');
  if (headers.length !== 1) return;
  const parts = headers.flatMap((header) =>
    header.split(';').map((part) => part.trim()),
  );
  const read = (name: string) => {
    const values = parts.filter((part) => part.startsWith(`${name}=`));
    if (values.length !== 1) return;
    try {
      const value = decodeURIComponent(values[0]!.slice(name.length + 1));
      if (!value || value.length > 16384) return;
      return fingerprintDocumentCredential(key, value);
    } catch {
      return;
    }
  };
  const nonce = read('crystal_oidc_nonce'),
    verifier = read('crystal_oidc_verifier');
  return nonce && verifier ? `${nonce}:${verifier}` : undefined;
}

interface Selection {
  documentId: string;
  fingerprint: string;
  carrier: 'cookie' | 'bearer';
  origin: string;
}
interface Connection {
  id: string;
  client: Socket;
  upstream?: Socket;
  identity: Omit<Selection, 'documentId'> | null;
  documentId?: string;
  unsupported: boolean;
  closed: boolean;
}
interface Fault {
  selection: Selection;
  lease: string;
  closedSockets: number;
  blockedPublications: number;
  refusedUpgrades: number;
}
export interface DocumentTransportFaultProxy {
  setUnavailable?(unavailable: boolean): void;
  apiOrigin: string;
  publicPort: number;
  backendPort: number;
  controlOrigin: string;
  capabilityKey: string;
  stop(): Promise<void>;
}
const loopback = (host: string) =>
  ['localhost', '127.0.0.1', '[::1]'].includes(host);
const safeId = (value: unknown): value is string =>
  typeof value === 'string' && /^[A-Za-z0-9_-]{1,180}$/.test(value);
const same = (a: Selection, b: Selection) =>
  a.documentId === b.documentId &&
  a.fingerprint === b.fingerprint &&
  a.carrier === b.carrier &&
  a.origin === b.origin;
const json = (res: ServerResponse, status: number, body: unknown) => {
  res.writeHead(status, { 'content-type': 'application/json' });
  res.end(JSON.stringify(body));
};
async function listen(
  server: Server,
  port: number,
  host: string,
): Promise<number> {
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, host, () => {
      server.off('error', reject);
      resolve((server.address() as { port: number }).port);
    });
  });
}
async function close(server: Server) {
  server.closeAllConnections();
  await new Promise<void>((resolve, reject) =>
    server.close((error) => (error ? reject(error) : resolve())),
  );
}
function rawHeader(req: IncomingMessage, name: string): string[] {
  const out: string[] = [];
  for (let i = 0; i < req.rawHeaders.length; i += 2)
    if (req.rawHeaders[i]!.toLowerCase() === name)
      out.push(req.rawHeaders[i + 1]!);
  return out;
}
function credential(
  req: IncomingMessage,
  key: string,
  webOrigin: string,
  upgrade: boolean,
): Connection['identity'] {
  const origins = rawHeader(req, 'origin');
  if (origins.length !== 1 && upgrade) return null;
  const origin = origins[0] ?? webOrigin;
  const cookies = rawHeader(req, 'cookie');
  const authorizations = rawHeader(req, 'authorization');
  if (origin === webOrigin && authorizations.length === 0) {
    const tokens = cookies.flatMap((value) =>
      value
        .split(';')
        .map((part) => part.trim())
        .filter((part) => part.startsWith('crystal_access_token=')),
    );
    if (tokens.length !== 1) return null;
    let token: string;
    try {
      token = decodeURIComponent(
        tokens[0]!.slice('crystal_access_token='.length),
      );
    } catch {
      return null;
    }
    if (!token || token.length > 16384) return null;
    return {
      origin,
      carrier: 'cookie',
      fingerprint: fingerprintDocumentCredential(key, token),
    };
  }
  if (origin !== 'tauri://localhost' || cookies.length !== 0) return null;
  let token: string | undefined;
  if (upgrade) {
    if (authorizations.length) return null;
    const protocol = rawHeader(req, 'sec-websocket-protocol');
    if (protocol.length !== 1) return null;
    const pair = protocol[0]!.split(',').map((value) => value.trim());
    if (pair.length !== 2 || pair[0] !== 'crystal-workspace-bearer-v2')
      return null;
    token = pair[1];
  } else {
    if (
      authorizations.length !== 1 ||
      !authorizations[0]!.startsWith('Bearer ')
    )
      return null;
    token = authorizations[0]!.slice(7);
  }
  if (!token || token.length > 16384 || /[\s,]/.test(token)) return null;
  return {
    origin,
    carrier: 'bearer',
    fingerprint: fingerprintDocumentCredential(key, token),
  };
}
/** Reads only one bounded real client hello from copied bytes; the original stream is never rewritten. */
function helloObserver(connection: Connection) {
  let pending = Buffer.alloc(0);
  return (chunk: Buffer) => {
    if (connection.documentId || connection.unsupported) return;
    pending = Buffer.concat([pending, chunk]);
    if (pending.length > 65536) {
      connection.unsupported = true;
      pending = Buffer.alloc(0);
      return;
    }
    if (pending.length < 2) return;
    const first = pending[0]!;
    if (first !== 0x81 || !(pending[1]! & 0x80)) {
      connection.unsupported = true;
      return;
    }
    let length = pending[1]! & 127;
    let offset = 2;
    if (length === 126) {
      if (pending.length < 4) return;
      length = pending.readUInt16BE(2);
      offset = 4;
    } else if (length === 127) {
      connection.unsupported = true;
      return;
    }
    if (pending.length < offset + 4 + length) return;
    const mask = pending.subarray(offset, offset + 4);
    const body = Buffer.from(pending.subarray(offset + 4, offset + 4 + length));
    for (let i = 0; i < body.length; i++) body[i] = body[i]! ^ mask[i % 4]!;
    try {
      const message = JSON.parse(body.toString('utf8'));
      const id = message.documentId;
      if (message.kind !== 'hello' || !safeId(id))
        connection.unsupported = true;
      else connection.documentId = id;
    } catch {
      connection.unsupported = true;
    }
    pending = Buffer.alloc(0);
  };
}
function selected(
  req: IncomingMessage,
  faults: Map<string, Fault>,
  key: string,
  webOrigin: string,
): Fault | undefined {
  const identity = credential(req, key, webOrigin, false);
  if (!identity) return;
  const match =
    /^\/rpc\/documents\/([A-Za-z0-9_-]+)\/(?:uploads\/(?:seed|update)|seed\/commit|updates\/commit)$/.exec(
      new URL(req.url ?? '/', 'http://localhost').pathname,
    );
  if (!match) return;
  return [...faults.values()].find((fault) =>
    same(fault.selection, { ...identity, documentId: match[1]! }),
  );
}
/** Run-owned transparent transport only. Credentials are fingerprinted for routing, never validated or adopted as authority. */
export async function startDocumentTransportFaultProxy(
  input: Readonly<{
    publicPort: number;
    backendOrigin: string;
    webOrigin: string;
    nativeHandoff?: boolean;
    allProductSurfaces?: boolean;
  }>,
): Promise<DocumentTransportFaultProxy> {
  const backend = new URL(input.backendOrigin),
    web = new URL(input.webOrigin);
  if (
    backend.protocol !== 'http:' ||
    !loopback(backend.hostname) ||
    backend.href !== `${backend.origin}/` ||
    !backend.port ||
    web.protocol !== 'http:' ||
    web.hostname !== 'localhost' ||
    web.href !== `${web.origin}/`
  )
    throw new Error('Fault proxy requires exact owned loopback origins');
  const capabilityKey = randomBytes(32).toString('hex');
  const connections = new Set<Connection>();
  const sockets = new Set<Socket>();
  const faults = new Map<string, Fault>();
  let unavailable = false;
  let stopping: Promise<void> | undefined;
  const handoffs = new Map<string, HandoffLease>();
  const tuples = new Map<string, HandoffLease>();
  let activeHandoff: HandoffLease | undefined;
  const unsafe = (res: ServerResponse) => res.destroy();
  const nativePath = '/auth/oidc/local/callback';
  const preflightPath = '/__e2e/native-handoff-preflight';
  const frontend = createServer((req, res) => {
    const pathname = new URL(req.url ?? '/', 'http://localhost').pathname;
    if (unavailable) {
      json(res, 503, { error: 'Owned test network unavailable' });
      return;
    }
    if (
      input.nativeHandoff &&
      req.method === 'GET' &&
      pathname === preflightPath
    ) {
      const body =
        '<h1>Benign native handoff preflight</h1><script nonce="task19preflight">window.task19PreflightExecuted=true</script>';
      const headers = blockTeamsHandoffScripts([
        {
          name: 'Content-Type',
          value: { type: 'string', value: 'text/html; charset=utf-8' },
        },
        { name: 'Cache-Control', value: { type: 'string', value: 'no-store' } },
        {
          name: 'Content-Security-Policy',
          value: {
            type: 'string',
            value:
              "default-src 'none'; script-src 'nonce-task19preflight'; object-src 'none'",
          },
        },
      ]);
      res.writeHead(
        200,
        headers.flatMap((header) => [header.name, header.value.value]),
      );
      res.end(body);
      return;
    }
    if (!input.allProductSurfaces && !/^\/(?:auth|rpc)\//.test(req.url ?? '')) {
      res.writeHead(404);
      res.end();
      return;
    }
    const tuple =
      input.nativeHandoff && req.method === 'GET' && pathname === nativePath
        ? handoffTuple(req, capabilityKey)
        : undefined;
    const handoff = tuple ? tuples.get(tuple) : undefined;
    if (handoff) {
      if (
        handoff.state !== 'live' ||
        handoff !== activeHandoff ||
        Date.now() >= handoff.expiresAt
      ) {
        handoff.state = 'retired';
        unsafe(res);
        return;
      }
      handoff.state = 'inflight';
    }
    const fault = selected(req, faults, capabilityKey, input.webOrigin);
    if (fault) {
      fault.blockedPublications++;
      json(res, 503, { error: 'Owned E2E publication transport unavailable' });
      return;
    }
    const upstream = request(
      {
        hostname: backend.hostname,
        port: backend.port,
        method: req.method,
        path: req.url,
        headers: req.rawHeaders,
      },
      (response) => {
        let headers = response.rawHeaders;
        if (handoff) {
          try {
            if (
              handoff.state !== 'inflight' ||
              handoff !== activeHandoff ||
              Date.now() >= handoff.expiresAt ||
              response.statusCode !== 200
            )
              throw new Error('Owned handoff retired or has unexpected status');
            const contentTypes = [];
            for (let i = 0; i < headers.length; i += 2)
              if (headers[i]!.toLowerCase() === 'content-type')
                contentTypes.push(headers[i + 1]!);
            if (
              contentTypes.length !== 1 ||
              !/^text\/html(?:\s*;|$)/i.test(contentTypes[0]!)
            )
              throw new Error('Owned handoff must have actual HTML type');
            const values: TeamsTransportHeader[] = [];
            for (let i = 0; i < headers.length; i += 2)
              values.push({
                name: headers[i]!,
                value: { type: 'string', value: headers[i + 1]! },
              });
            headers = blockTeamsHandoffScripts(values).flatMap((header) => [
              header.name,
              header.value.value,
            ]);
            handoff.state = 'consumed';
          } catch {
            handoff.state = 'retired';
            response.destroy();
            upstream.destroy();
            unsafe(res);
            return;
          }
        }
        res.writeHead(
          response.statusCode ?? 502,
          response.statusMessage,
          headers,
        );
        if (
          process.env.CRYSTAL_E2E_NATIVE_API_DIAGNOSTICS === '1' &&
          req.url?.split('?')[0] === '/auth/native/sign-out' &&
          (response.statusCode ?? 0) >= 400
        ) {
          let diagnostic = '';
          response.on('data', (chunk: Buffer) => {
            if (diagnostic.length < 4096) diagnostic += chunk.toString('utf8');
          });
          response.on('end', () => {
            try {
              const value: unknown = JSON.parse(diagnostic);
              const code =
                typeof value === 'object' &&
                value !== null &&
                'error' in value &&
                typeof value.error === 'string' &&
                /^[A-Z_]{1,80}$/.test(value.error)
                  ? value.error
                  : 'UNCLASSIFIED';
              console.log(
                `[native auth diagnostic] sign-out HTTP ${response.statusCode} ${code}`,
              );
            } catch {
              /* Response bodies and credentials are never printed. */
            }
          });
        }
        response.pipe(res);
      },
    );
    upstream.on('error', () => {
      if (handoff) {
        handoff.state = 'retired';
        unsafe(res);
      } else {
        if (!res.headersSent) res.writeHead(502);
        res.end();
      }
    });
    req.on('aborted', () => upstream.destroy());
    res.on('close', () => upstream.destroy());
    req.pipe(upstream);
  });
  frontend.on('connection', (sock) => {
    sockets.add(sock);
    sock.on('close', () => sockets.delete(sock));
  });
  frontend.on('upgrade', (req, client, head) => {
    if (unavailable) {
      client.destroy();
      return;
    }
    if (
      new URL(req.url ?? '/', 'http://localhost').pathname !==
      '/realtime/workspace'
    ) {
      client.destroy();
      return;
    }
    const identity = credential(req, capabilityKey, input.webOrigin, true);
    const fault = identity
      ? [...faults.values()].find(
          (value) =>
            value.selection.fingerprint === identity.fingerprint &&
            value.selection.origin === identity.origin &&
            value.selection.carrier === identity.carrier,
        )
      : undefined;
    if (fault) {
      fault.refusedUpgrades++;
      client.write(
        'HTTP/1.1 503 Service Unavailable\r\nConnection: close\r\nContent-Length: 0\r\n\r\n',
      );
      client.end();
      return;
    }
    if (connections.size >= 64) {
      client.destroy();
      return;
    }
    const connection: Connection = {
      id: randomUUID(),
      client: client as Socket,
      identity,
      unsupported: false,
      closed: false,
    };
    connections.add(connection);
    const observe = helloObserver(connection);
    const upstream = request({
      hostname: backend.hostname,
      port: backend.port,
      method: req.method,
      path: req.url,
      headers: req.rawHeaders,
    });
    upstream.on('upgrade', (response, sock, upstreamHead) => {
      connection.upstream = sock as Socket;
      sockets.add(sock as Socket);
      sock.on('close', () => sockets.delete(sock as Socket));
      let headers = `HTTP/${response.httpVersion} ${response.statusCode} ${response.statusMessage}\r\n`;
      for (let i = 0; i < response.rawHeaders.length; i += 2)
        headers += `${response.rawHeaders[i]}: ${response.rawHeaders[i + 1]}\r\n`;
      client.write(`${headers}\r\n`);
      if (upstreamHead.length) client.write(upstreamHead);
      client.on('data', observe);
      if (head.length) {
        observe(head);
        sock.write(head);
      }
      client.pipe(sock);
      sock.pipe(client);
      sock.on('error', () => client.destroy());
      sock.on('close', () => client.destroy());
    });
    upstream.on('response', (response) => {
      client.write(
        `HTTP/1.1 ${response.statusCode ?? 502} Refused\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`,
      );
      response.resume();
      client.end();
    });
    upstream.on('error', () => client.destroy());
    client.on('error', () => upstream.destroy());
    client.on('close', () => {
      connection.closed = true;
      connection.upstream?.destroy();
      upstream.destroy();
      connections.delete(connection);
    });
    upstream.end();
  });
  const control = createServer((req, res) => {
    void (async () => {
      const key = req.headers['x-crystal-e2e-fault-key'];
      if (
        req.method !== 'POST' ||
        req.headers.origin ||
        typeof key !== 'string' ||
        key.length !== capabilityKey.length ||
        !timingSafeEqual(Buffer.from(key), Buffer.from(capabilityKey))
      ) {
        json(res, 403, { error: 'Denied' });
        return;
      }
      let bytes = 0;
      const chunks: Buffer[] = [];
      for await (const chunk of req) {
        bytes += chunk.length;
        if (bytes > 4096) {
          json(res, 413, { error: 'Bound exceeded' });
          return;
        }
        chunks.push(Buffer.from(chunk));
      }
      let body: Record<string, unknown>;
      try {
        body = JSON.parse(Buffer.concat(chunks).toString());
        if (!body || typeof body !== 'object' || Array.isArray(body))
          throw Error();
      } catch {
        json(res, 400, { error: 'Invalid command' });
        return;
      }
      if (req.url?.startsWith('/handoff/')) {
        if (!input.nativeHandoff) {
          json(res, 404, { error: 'Native handoff fixture is not selected' });
          return;
        }
        if (
          req.url === '/handoff/preflight' &&
          Object.keys(body).length === 0
        ) {
          json(res, 200, {
            url: `http://localhost:${publicPort}${preflightPath}`,
          });
          return;
        }
        if (req.url === '/handoff/activate') {
          if (
            Object.keys(body).sort().join(',') !==
              'nonceFingerprint,verifierFingerprint' ||
            ![body.nonceFingerprint, body.verifierFingerprint].every(
              (value) =>
                typeof value === 'string' && /^[a-f0-9]{64}$/.test(value),
            )
          ) {
            json(res, 400, { error: 'Invalid owned tuple' });
            return;
          }
          const tuple = `${body.nonceFingerprint}:${body.verifierFingerprint}`;
          if (tuples.has(tuple) || tuples.size >= 64) {
            json(res, 409, {
              error: 'Replayed tuple or bounded lifetime exhausted',
            });
            return;
          }
          if (activeHandoff) activeHandoff.state = 'retired';
          const value: HandoffLease = {
            lease: randomUUID(),
            tuple,
            expiresAt: Date.now() + 30_000,
            state: 'live',
          };
          handoffs.set(value.lease, value);
          tuples.set(tuple, value);
          activeHandoff = value;
          json(res, 200, { lease: value.lease });
          return;
        }
        if (
          (req.url === '/handoff/retire' ||
            req.url === '/handoff/browser-closed') &&
          Object.keys(body).join(',') === 'lease' &&
          safeId(body.lease)
        ) {
          const value = handoffs.get(body.lease);
          if (!value) {
            json(res, 409, { error: 'Foreign owned lease' });
            return;
          }
          value.state = 'retired';
          if (activeHandoff === value) activeHandoff = undefined;
          // Only a runner-confirmed closed owned Chrome releases this tombstone.
          if (req.url === '/handoff/browser-closed') {
            handoffs.delete(value.lease);
            if (tuples.get(value.tuple) === value) tuples.delete(value.tuple);
          }
          json(res, 200, { retired: true });
          return;
        }
        json(res, 400, { error: 'Invalid native handoff control' });
        return;
      }
      if (req.url === '/activate') {
        if (
          Object.keys(body).sort().join(',') !==
            'carrier,documentId,fingerprint,origin' ||
          !safeId(body.documentId) ||
          typeof body.fingerprint !== 'string' ||
          !/^[a-f0-9]{64}$/.test(body.fingerprint) ||
          !['cookie', 'bearer'].includes(String(body.carrier)) ||
          ![input.webOrigin, 'tauri://localhost'].includes(String(body.origin))
        ) {
          json(res, 400, { error: 'Invalid selection' });
          return;
        }
        const selection = body as unknown as Selection;
        const matches = [...connections].filter(
          (conn) =>
            !conn.closed &&
            !conn.unsupported &&
            conn.upstream &&
            !conn.upstream.destroyed &&
            conn.documentId &&
            conn.identity &&
            same(selection, { ...conn.identity, documentId: conn.documentId }),
        );
        if (
          matches.length !== 1 ||
          [...faults.values()].some((value) => same(value.selection, selection))
        ) {
          json(res, 409, { error: 'No unique acquired writer' });
          return;
        }
        const connection = matches[0]!;
        const fault: Fault = {
          selection,
          lease: randomUUID(),
          closedSockets: 0,
          blockedPublications: 0,
          refusedUpgrades: 0,
        };
        faults.set(fault.lease, fault);
        const retire = async (socket: Socket) => {
          if (socket.destroyed)
            throw new Error('Selected socket retired before fault admission');
          await new Promise<void>((resolve) => {
            socket.once('close', () => {
              fault.closedSockets++;
              resolve();
            });
            socket.destroy();
          });
        };
        try {
          await Promise.all([
            retire(connection.client),
            retire(connection.upstream!),
          ]);
          if (fault.closedSockets !== 2)
            throw new Error('Selected socket ends did not both retire');
          json(res, 200, {
            lease: fault.lease,
            closedSockets: fault.closedSockets,
            blockedPublications: 0,
            refusedUpgrades: 0,
          });
        } catch {
          faults.delete(fault.lease);
          json(res, 409, { error: 'Writer retirement was not established' });
        }
        return;
      }
      if (req.url === '/restore' || req.url === '/status') {
        if (
          Object.keys(body).join(',') !== 'lease' ||
          !safeId(body.lease) ||
          !faults.has(body.lease)
        ) {
          json(res, 409, { error: 'Foreign or retired lease' });
          return;
        }
        const fault = faults.get(body.lease)!;
        if (req.url === '/restore') faults.delete(body.lease);
        json(res, 200, {
          lease: fault.lease,
          closedSockets: fault.closedSockets,
          blockedPublications: fault.blockedPublications,
          refusedUpgrades: fault.refusedUpgrades,
        });
        return;
      }
      json(res, 404, { error: 'Unknown command' });
    })().catch(() => {
      if (!res.destroyed && !res.headersSent)
        json(res, 400, { error: 'Interrupted owned command' });
    });
  });
  let publicPort = 0,
    controlPort = 0;
  try {
    publicPort = await listen(frontend, input.publicPort, 'localhost');
    controlPort = await listen(control, 0, '127.0.0.1');
  } catch (error) {
    for (const sock of sockets) sock.destroy();
    if (frontend.listening) await close(frontend);
    if (control.listening) await close(control);
    throw error;
  }
  return {
    setUnavailable(value) {
      unavailable = value;
      if (value)
        for (const connection of connections) {
          connection.client.destroy();
          connection.upstream?.destroy();
        }
    },
    apiOrigin: `http://localhost:${publicPort}`,
    publicPort,
    backendPort: Number(backend.port),
    controlOrigin: `http://127.0.0.1:${controlPort}`,
    capabilityKey,
    stop() {
      stopping ??= (async () => {
        faults.clear();
        handoffs.clear();
        tuples.clear();
        activeHandoff = undefined;
        for (const conn of connections) {
          conn.client.destroy();
          conn.upstream?.destroy();
        }
        for (const sock of sockets) sock.destroy();
        await Promise.all([close(control), close(frontend)]);
      })();
      return stopping;
    },
  };
}
