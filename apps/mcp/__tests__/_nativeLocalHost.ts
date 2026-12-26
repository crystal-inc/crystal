import assert from 'node:assert/strict';
import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { mkdtemp, rm, writeFile, chmod } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import type { LocalMcpHostAuthorization } from '@repo/api-contracts/mcp-host/authority';
import {
  parseHostCommand,
  type HostCommand,
  type McpToolResult,
} from '@repo/api-contracts/mcp-host/relay';
import { closeServer, portOf } from './_http';

export const hostOrigin = 'tauri://localhost';
const executable = fileURLToPath(new URL('../dist/mcp.mjs', import.meta.url));
const macPlatform = new URL('_macPlatform.mjs', import.meta.url).href;
// Match the native shell's startup and control-pipe deadline in local_mcp.rs.
const NATIVE_REPLY_TIMEOUT_MS = 15_000;
export const fixtureImage =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+j/aQAAAAASUVORK5CYII=';

export async function until(
  predicate: () => boolean,
  description: string,
  timeout = 5000,
) {
  const deadline = Date.now() + timeout;
  while (!predicate()) {
    if (Date.now() >= deadline) throw new Error(`Timed out: ${description}`);
    await delay(10);
  }
}

/** Records only the external editor boundary. This is not the helper/Yjs integration. */
export class NativeFixture {
  readonly backendRequests: {
    path: string;
    authorization?: string;
    body: unknown;
  }[] = [];
  hostedAllowed = false;
  readonly backend = createServer(async (request, response) => {
    let body = '';
    for await (const chunk of request) body += chunk;
    this.backendRequests.push({
      path: request.url ?? '',
      authorization: request.headers.authorization,
      body: body ? JSON.parse(body) : undefined,
    });
    const allowed =
      this.hostedAllowed &&
      request.url === '/mcp/host-grants/verify' &&
      request.headers.authorization === 'Bearer fixture-grant';
    response
      .writeHead(
        allowed
          ? 200
          : request.headers.authorization === 'Bearer fixture-grant'
            ? 401
            : 503,
        { 'content-type': 'application/json' },
      )
      .end(
        JSON.stringify(
          allowed
            ? {
                binding: JSON.parse(body),
                userId: 'fixture-user',
                sessionId: 'fixture-session',
                sessionGeneration: 1,
                expiresAt: Date.now() + 120_000,
              }
            : {},
        ),
      );
  });
  home = '';
  connection = { origin: '', clients: [] as unknown[] };
  child?: ChildProcessWithoutNullStreams;
  private lines?: ReturnType<typeof createInterface>;
  private replies: unknown[] = [];
  private stderr = '';
  private readonly clients = new Set<Client>();
  private readonly hosts = new Set<EditorBoundary>();
  get env() {
    return {
      HOME: this.home,
      CODEX_HOME: join(this.home, 'codex'),
      CLAUDE_CONFIG_DIR: join(this.home, 'claude'),
      XDG_CONFIG_HOME: join(this.home, 'config'),
      XDG_DATA_HOME: join(this.home, 'data'),
      XDG_CACHE_HOME: join(this.home, 'cache'),
      APPDATA: join(this.home, 'appdata'),
      LOCALAPPDATA: join(this.home, 'localappdata'),
      TMPDIR: this.home,
      TMP: this.home,
      TEMP: this.home,
      PATH: process.env.PATH ?? '',
    };
  }
  get connectionPath() {
    return join(this.home, 'relay/connection.json');
  }
  async initialize() {
    this.home = await mkdtemp(join(tmpdir(), 'crystal-native-tools-'));
    const launcher = join(this.home, 'fake-editor');
    await writeFile(launcher, `#!${process.execPath}\nprocess.exit(0);\n`);
    await chmod(launcher, 0o700);
    await new Promise<void>((resolve, reject) => {
      this.backend.once('error', reject);
      this.backend.listen(0, '127.0.0.1', resolve);
    });
  }
  /** `defaultPort`: start as the app does, at the installation's own address (no fixed `port`). */
  async start(
    options: {
      defaultPort?: number;
      /** Keep this installation's entries in the agent apps under `home` working. */
      clientName?: string;
      /** Run as on a Mac, whatever hosts the test. */
      mac?: boolean;
    } = {},
  ) {
    this.replies = [];
    this.stderr = '';
    // The app starts its helper with a cleared environment: no PATH (`local_mcp.rs`).
    const { PATH: _path, ...env } = this.env;
    const child = spawn(
      process.execPath,
      [
        ...(options.mac ? ['--import', macPlatform] : []),
        executable,
        '--native',
      ],
      { env, stdio: ['pipe', 'pipe', 'pipe'] },
    );
    this.child = child;
    child.stderr.on('data', (chunk) => {
      this.stderr += chunk;
    });
    this.lines = createInterface({ input: child.stdout });
    this.lines.on('line', (line) => this.replies.push(JSON.parse(line)));
    this.send({
      apiOrigin: `http://127.0.0.1:${portOf(this.backend)}`,
      hostOrigin,
      dataDirectory: join(this.home, 'relay'),
      clientName: options.clientName ?? 'isolated-fixture',
      ...(options.defaultPort === undefined
        ? { port: 0 }
        : { defaultPort: options.defaultPort }),
      configureClients: options.clientName !== undefined,
      // Agent apps are found only under `home`, never on this Mac.
      searchPlaces: { applications: [], commands: [] },
      applicationPath: join(this.home, 'fake-editor'),
    });
    this.connection = (await this.next('startup')) as typeof this.connection;
    return this.connection;
  }
  private send(input: unknown) {
    assert.ok(this.child);
    this.child.stdin.write(JSON.stringify(input) + '\n');
  }
  private async next(action: string) {
    const child = this.child;
    assert.ok(child);
    await until(
      () => {
        if (this.replies.length) return true;
        if (child.exitCode !== null || child.signalCode !== null)
          throw new Error(`Native exited during ${action}: ${this.stderr}`);
        return false;
      },
      `native control reply for ${action}`,
      NATIVE_REPLY_TIMEOUT_MS,
    );
    return this.replies.shift();
  }
  async control(input: Record<string, unknown>) {
    const id = randomUUID();
    this.send({ id, ...input });
    const reply = (await this.next(String(input.action))) as {
      id: string;
      result?: unknown;
      error?: string;
    };
    assert.equal(reply.id, id);
    assert.equal(reply.error, undefined);
    return reply.result;
  }
  async legacyResolve() {
    this.send({ action: 'resolve' });
    return this.next('legacy resolve');
  }
  async proof(hostId = randomUUID(), sessionId = 'fixture-session') {
    const challenge = await (
      await fetch(this.connection.origin + '/host/challenge', {
        signal: AbortSignal.timeout(5000),
      })
    ).json();
    const binding = { ...challenge, hostId };
    const authorization = (await this.control({
      action: 'authorize-local-host',
      binding,
      scope: {
        userId: 'fixture-user',
        sessionId,
        libraryId: 'local-library',
      },
      expiresAt: Date.now() + 120_000,
    })) as LocalMcpHostAuthorization;
    return { hostId, authorization };
  }
  async register(input: {
    hostId: string;
    authorization?: LocalMcpHostAuthorization;
    grant?: string;
  }) {
    return fetch(this.connection.origin + '/host/register', {
      method: 'POST',
      signal: AbortSignal.timeout(5000),
      headers: { Origin: hostOrigin, 'content-type': 'application/json' },
      body: JSON.stringify({ surface: 'app', ...input }),
    });
  }
  async host(input: {
    hostId: string;
    authorization?: LocalMcpHostAuthorization;
    grant?: string;
  }) {
    const response = await this.register(input);
    assert.equal(response.status, 200, await response.clone().text());
    const registered = (await response.json()) as {
      hostToken: string;
      expiresAt: number;
    };
    assert.deepEqual(Object.keys(registered).sort(), [
      'expiresAt',
      'hostToken',
    ]);
    const host = new EditorBoundary(
      this.connection.origin,
      registered.hostToken,
    );
    this.hosts.add(host);
    host.start();
    return host;
  }
  async client(name: string) {
    const client = new Client({ name, version: '1' });
    this.clients.add(client);
    await client.connect(
      new StdioClientTransport({
        command: process.execPath,
        args: [executable, '--stdio', '--connection', this.connectionPath],
        env: this.env,
        stderr: 'pipe',
      }),
      { timeout: 5000 },
    );
    return client;
  }
  async stop() {
    const child = this.child;
    if (!child) return;
    if (child.exitCode === null) {
      const exited = once(child, 'exit');
      child.kill('SIGTERM');
      const timer = setTimeout(() => child.kill('SIGKILL'), 5000);
      try {
        await exited;
      } finally {
        clearTimeout(timer);
      }
    }
    this.lines?.close();
    this.child = undefined;
  }
  async close() {
    await Promise.allSettled([...this.clients].map((client) => client.close()));
    await Promise.allSettled([...this.hosts].map((host) => host.close()));
    await this.stop();
    await closeServer(this.backend);
    if (this.home) await rm(this.home, { recursive: true, force: true });
  }
}

export class EditorBoundary {
  readonly commands: HostCommand[] = [];
  readonly nodes = new Map<string, string>();
  readonly claims = new Map<string, Set<string>>();
  holdWrites = false;
  private readonly abort = new AbortController();
  private polling?: Promise<void>;
  private failure?: unknown;
  constructor(
    readonly origin: string,
    readonly token: string,
  ) {}
  get headers() {
    return {
      Origin: hostOrigin,
      Authorization: 'Bearer ' + this.token,
      'content-type': 'application/json',
    };
  }
  start() {
    this.polling = this.poll().catch((error) => {
      if (!this.abort.signal.aborted) this.failure = error;
    });
  }
  check() {
    if (this.failure) throw this.failure;
  }
  private async poll() {
    while (!this.abort.signal.aborted) {
      const response = await fetch(this.origin + '/host/poll', {
        headers: this.headers,
        signal: this.abort.signal,
      });
      if (response.status === 204) continue;
      if (response.status === 401 || response.status === 410) return;
      assert.equal(response.status, 200);
      const command = parseHostCommand(await response.json());
      this.commands.push(command);
      if (command.kind === 'release-connection') {
        this.claims.delete(command.connectionId);
        continue;
      }
      if (command.kind !== 'call') continue;
      const result = this.result(command);
      if (command.name === 'write' && this.holdWrites) continue;
      const accepted = await fetch(this.origin + '/host/results', {
        method: 'POST',
        headers: this.headers,
        signal: this.abort.signal,
        body: JSON.stringify({ callId: command.callId, result }),
      });
      assert.equal(accepted.status, 200);
    }
  }
  private result(
    command: Extract<HostCommand, { kind: 'call' }>,
  ): McpToolResult {
    if (command.name === '__describe')
      return {
        content: [],
        structuredContent: {
          instructions: 'Shared catalog at isolated editor boundary',
          tools: ['write', 'read', 'look', 'complete_node_work'].map(
            (name) => ({
              name,
              description: `fixture ${name}`,
              inputJsonSchema: {
                type: 'object',
                properties: {
                  nodeId: { type: 'string' },
                  value: { type: 'string' },
                },
              },
              readOnly: name === 'read' || name === 'look',
            }),
          ),
        },
      };
    const nodeId = String(command.input.nodeId);
    if (command.name === 'write') {
      this.nodes.set(nodeId, String(command.input.value));
      const claims = this.claims.get(command.connectionId) ?? new Set<string>();
      claims.add(nodeId);
      this.claims.set(command.connectionId, claims);
      return {
        content: [{ type: 'text', text: 'boundary write accepted' }],
        structuredContent: {
          nodeId,
          activity: { state: 'working', connectionId: command.connectionId },
        },
      };
    }
    if (command.name === 'look')
      return {
        content: [{ type: 'image', mimeType: 'image/png', data: fixtureImage }],
      };
    if (command.name === 'complete_node_work') {
      this.claims.get(command.connectionId)?.delete(nodeId);
      return {
        content: [{ type: 'text', text: 'boundary work complete' }],
        structuredContent: { nodeId, state: 'complete' },
      };
    }
    assert.equal(command.name, 'read');
    return {
      content: [{ type: 'text', text: this.nodes.get(nodeId) ?? 'missing' }],
      structuredContent: { nodeId, value: this.nodes.get(nodeId) ?? null },
    };
  }
  async close() {
    this.abort.abort();
    await this.polling;
    this.check();
  }
}
