import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { productAccessSchema } from '@repo/api-contracts/product-access';
import { provisionTestAccount } from './testAccount.ts';
import {
  startDistributionControl,
  DISTRIBUTION_ORIGIN_ENV,
  DISTRIBUTION_KEY_ENV,
  type DistributionControl,
} from './distributionControl.ts';
/**
 * Starts one isolated, throwaway server stack for an E2E auth run: its own Postgres, Redis,
 * MinIO and Mailpit containers on random host ports, and the real API server process in
 * front of them on the fixed E2E API port.
 *
 * Isolation is the whole point. The server's own docker-compose.yml runs under a fixed project
 * name, and other worktrees keep live data in it: a run that reused it could migrate or wipe
 * somebody else's database. Testcontainers gives every run fresh containers with random ports,
 * and its reaper removes them even if this process dies before `stop()`.
 */
import { spawn, type ChildProcess } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { connect, createServer } from 'node:net';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { CreateBucketCommand, S3Client } from '@aws-sdk/client-s3';
import {
  MinioContainer,
  type StartedMinioContainer,
} from '@testcontainers/minio';
import { PostgreSqlContainer } from '@testcontainers/postgresql';
import { RedisContainer } from '@testcontainers/redis';
import { GenericContainer, Wait } from 'testcontainers';

import { resolveE2EApiServer } from '../../config/apiServer.ts';
import { resolveWebE2EServer } from '../../config/webServer.ts';
import { AUTH_STACK_IMAGES } from './images.ts';
import { killProcessGroupOnExit } from './processGroup.ts';
import {
  startLocalOidcProvider,
  type LocalOidcProvider,
} from './localOidcProvider.ts';
import {
  startDocumentTransportFaultProxy,
  DOCUMENT_FAULT_ORIGIN_ENV,
  DOCUMENT_FAULT_KEY_ENV,
  type DocumentTransportFaultProxy,
} from './documentTransportFaultProxy.ts';
import { composeServerEnv } from './serverEnv.ts';

export interface RunningAuthStack {
  readonly apiOrigin: string;
  readonly webOrigin: string;
  readonly mailpitApiOrigin: string;
  readonly localOidc?: LocalOidcProvider;
  readonly documentTransportFault?: DocumentTransportFaultProxy;
  setProductEdition?(
    userId: string,
    edition: 'free' | 'pro',
    revision: string,
  ): Promise<import('@repo/api-contracts/product-access').ProductAccess>;
  stop(): Promise<void>;
}

const SERVER_DIRECTORY = fileURLToPath(
  new URL('../../../../apps/server/', import.meta.url),
);
const SERVER_TSX = fileURLToPath(
  new URL('../../../../apps/server/node_modules/.bin/tsx', import.meta.url),
);

// The production lifecycle HeadBucket-probes the artifact bucket before it listens, so the
// bucket has to exist before the server starts: the job compose's `minio-init` does locally.
const ARTIFACT_BUCKET = 'crystal-design-agent';

const MAILPIT_SMTP_PORT = 1025;
const MAILPIT_HTTP_PORT = 8025;

// 401, not 200, is "ready": it can only come from the auth routes, which main/api.ts mounts
// after migrations and the dependency probes succeed, and it proves the web origin is admitted
// (a refused origin answers 403). Nobody is signed in yet, so a 200 never arrives.
const READY_STATUS = 401;
const READINESS_TIMEOUT_MS = 120_000;
const READINESS_POLL_MS = 500;

// How long the server gets to drain on SIGTERM before its whole process group is killed.
const SERVER_STOP_GRACE_MS = 15_000;
const SERVER_OUTPUT_TAIL_LINES = 40;

/**
 * True when nothing answers on the port and it can be bound. Both checks are needed: on macOS
 * a listen probe alone can succeed next to a server bound to a different address of the same
 * port (the private launcher hit exactly that), while a connect probe alone cannot see a port
 * that is bound but refuses connections.
 */
export async function isPortFree(port: number): Promise<boolean> {
  const answers = await Promise.all(
    ['127.0.0.1', '::1'].map((host) => acceptsConnection(host, port)),
  );
  if (answers.some(Boolean)) {
    return false;
  }
  return canListen(port);
}

function acceptsConnection(host: string, port: number): Promise<boolean> {
  return new Promise((resolve) => {
    const socket = connect({ host, port });
    socket.setTimeout(1_000);
    socket.once('connect', () => {
      socket.destroy();
      resolve(true);
    });
    socket.once('timeout', () => {
      socket.destroy();
      resolve(false);
    });
    socket.once('error', () => resolve(false));
  });
}

function canListen(port: number): Promise<boolean> {
  return new Promise((resolve) => {
    const server = createServer();
    server.once('error', () => resolve(false));
    server.listen(port, '127.0.0.1', () => server.close(() => resolve(true)));
  });
}

function randomSecret(bytes: number): string {
  return randomBytes(bytes).toString('hex');
}

/**
 * Starts every container in parallel. If any of them fails, the ones that did start are
 * stopped before the error propagates: a half-started stack must not outlive its caller.
 */
async function startContainers(
  credentials: Readonly<{ minioUser: string; minioPassword: string }>,
) {
  const started = await Promise.allSettled([
    new PostgreSqlContainer(AUTH_STACK_IMAGES.postgres).start(),
    new RedisContainer(AUTH_STACK_IMAGES.redis).start(),
    new MinioContainer(AUTH_STACK_IMAGES.minio)
      .withUsername(credentials.minioUser)
      .withPassword(credentials.minioPassword)
      .start(),
    new GenericContainer(AUTH_STACK_IMAGES.mailpit)
      .withExposedPorts(MAILPIT_SMTP_PORT, MAILPIT_HTTP_PORT)
      .withWaitStrategy(Wait.forHttp('/api/v1/info', MAILPIT_HTTP_PORT))
      .start(),
  ]);
  const [postgres, redis, minio, mailpit] = started;
  if (
    postgres.status === 'rejected' ||
    redis.status === 'rejected' ||
    minio.status === 'rejected' ||
    mailpit.status === 'rejected'
  ) {
    await Promise.allSettled(
      started.flatMap((result) =>
        result.status === 'fulfilled' ? [result.value.stop()] : [],
      ),
    );
    throw started.find((result) => result.status === 'rejected')!.reason;
  }
  return {
    postgres: postgres.value,
    redis: redis.value,
    minio: minio.value,
    mailpit: mailpit.value,
  };
}

// Same as the server's own integration tests: create the bucket through the S3 API itself.
async function createArtifactBucket(
  minio: StartedMinioContainer,
): Promise<void> {
  const s3 = new S3Client({
    endpoint: minio.getConnectionUrl(),
    region: 'us-east-1',
    forcePathStyle: true,
    credentials: {
      accessKeyId: minio.getUsername(),
      secretAccessKey: minio.getPassword(),
    },
  });
  try {
    await s3.send(new CreateBucketCommand({ Bucket: ARTIFACT_BUCKET }));
  } finally {
    s3.destroy();
  }
}

/** Keeps the last lines the server wrote, so a failed start can say why it failed. */
function captureOutput(
  child: ChildProcess,
  log: (line: string) => void,
): () => readonly string[] {
  const tail: string[] = [];
  const onChunk = (stream: string) => {
    let pending = '';
    return (chunk: Buffer) => {
      pending += chunk.toString('utf8');
      const lines = pending.split('\n');
      pending = lines.pop() ?? '';
      for (const line of lines) {
        const labelled = `server ${stream}: ${line}`;
        tail.push(labelled);
        if (tail.length > SERVER_OUTPUT_TAIL_LINES) {
          tail.shift();
        }
        log(labelled);
      }
    };
  };
  child.stdout?.on('data', onChunk('stdout'));
  child.stderr?.on('data', onChunk('stderr'));
  return () => tail;
}

function processGroupAlive(pid: number): boolean {
  try {
    process.kill(-pid, 0);
    return true;
  } catch {
    return false;
  }
}

async function waitForGroupExit(
  pid: number,
  timeoutMs: number,
): Promise<boolean> {
  const deadline = Date.now() + timeoutMs;
  while (processGroupAlive(pid)) {
    if (Date.now() >= deadline) {
      return false;
    }
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  return true;
}

/**
 * Stops the WHOLE process group, not just the direct child: `tsx` runs the server as its own
 * child process, so killing only the `tsx` parent could leave the real server holding the API
 * port for the next run.
 */
async function stopServerProcess(child: ChildProcess): Promise<void> {
  const pid = child.pid;
  if (pid === undefined) {
    return;
  }
  try {
    process.kill(-pid, 'SIGTERM');
  } catch {
    return; // the group is already gone
  }
  if (!(await waitForGroupExit(pid, SERVER_STOP_GRACE_MS))) {
    try {
      process.kill(-pid, 'SIGKILL');
    } catch {
      // exited between the check and the kill
    }
    await waitForGroupExit(pid, 5_000);
  }
}

async function waitUntilReady(
  input: Readonly<{
    apiOrigin: string;
    webOrigin: string;
    child: ChildProcess;
    outputTail: () => readonly string[];
    spawnErrors: readonly Error[];
  }>,
): Promise<void> {
  const { apiOrigin, webOrigin, child, outputTail, spawnErrors } = input;
  const deadline = Date.now() + READINESS_TIMEOUT_MS;
  let lastObserved = 'no response yet';
  while (Date.now() < deadline) {
    if (spawnErrors.length > 0) {
      throw new Error(
        `The E2E API server could not be started: ${spawnErrors[0]!.message}`,
      );
    }
    if (child.exitCode !== null || child.signalCode !== null) {
      throw new Error(
        `The E2E API server exited before it became ready (code ${child.exitCode}, signal ${child.signalCode}). Last output:\n${outputTail().join('\n')}`,
      );
    }
    try {
      const response = await fetch(`${apiOrigin}/auth/session`, {
        headers: { Origin: webOrigin },
        signal: AbortSignal.timeout(2_000),
      });
      await response.body?.cancel();
      if (response.status === READY_STATUS) {
        return;
      }
      lastObserved = `HTTP ${response.status}`;
    } catch (error) {
      lastObserved = error instanceof Error ? error.message : String(error);
    }
    await new Promise((resolve) => setTimeout(resolve, READINESS_POLL_MS));
  }
  throw new Error(
    `The E2E API server did not answer GET ${apiOrigin}/auth/session with ${READY_STATUS} within ${READINESS_TIMEOUT_MS / 1_000}s (last: ${lastObserved}). Last output:\n${outputTail().join('\n')}`,
  );
}

export async function startAuthStack(
  input: Readonly<{
    log?: (line: string) => void;
    teams?: boolean;
    nativeProvider?: boolean;
    documentTransportFault?: boolean;
    distribution?: boolean;
    localOidc?:
      boolean | Readonly<{ coop: 'same-origin' | 'same-origin-allow-popups' }>;
  }> = {},
): Promise<RunningAuthStack> {
  const log = input.log ?? (() => {});
  const api = resolveE2EApiServer();
  const webOrigin = resolveWebE2EServer().baseUrl;

  // Refuse to mistake another checkout's server for ours: readiness is "something answers
  // 401 on this port", which a leftover server would satisfy while running other code
  // against other data.
  if (!(await isPortFree(api.port))) {
    throw new Error(
      `E2E API port ${api.port} is already in use. Stop whatever is listening there, or choose another port with CRYSTAL_E2E_API_PORT.`,
    );
  }

  // Generated per run and never written anywhere: the credentials only have to agree between
  // these containers and this one server process.
  const minioUser = `e2e${randomSecret(6)}`;
  const minioPassword = randomSecret(24);

  log('starting postgres, redis, minio and mailpit containers');
  const containers = await startContainers({ minioUser, minioPassword });
  // eslint-disable-next-line prefer-const -- `stop` may read it before it is set.
  let distribution: DistributionControl | undefined;
  let operatorEnv: Readonly<Record<string, string>> | undefined;
  let localOidc: LocalOidcProvider | undefined;
  let documentTransportFault: DocumentTransportFaultProxy | undefined;
  const previousFaultEnv = {
    origin: process.env[DOCUMENT_FAULT_ORIGIN_ENV],
    key: process.env[DOCUMENT_FAULT_KEY_ENV],
  };
  let child: ChildProcess | undefined;
  let disarmExitGuard: (() => void) | undefined;
  const spawnErrors: Error[] = [];
  let stopping: Promise<void> | undefined;

  const stop = (): Promise<void> => {
    stopping ??= (async () => {
      if (child !== undefined) {
        await stopServerProcess(child);
      }
      disarmExitGuard?.();
      await localOidc?.close();
      await documentTransportFault?.stop();
      await distribution?.close();
      if (process.env[DISTRIBUTION_ORIGIN_ENV] === distribution?.origin)
        delete process.env[DISTRIBUTION_ORIGIN_ENV];
      if (process.env[DISTRIBUTION_KEY_ENV] === distribution?.key)
        delete process.env[DISTRIBUTION_KEY_ENV];
      if (documentTransportFault)
        for (const [name, owned, previous] of [
          [
            DOCUMENT_FAULT_ORIGIN_ENV,
            documentTransportFault.controlOrigin,
            previousFaultEnv.origin,
          ],
          [
            DOCUMENT_FAULT_KEY_ENV,
            documentTransportFault.capabilityKey,
            previousFaultEnv.key,
          ],
        ] as const) {
          if (process.env[name] === owned) {
            if (previous === undefined) delete process.env[name];
            else process.env[name] = previous;
          }
        }
      await Promise.allSettled(
        Object.values(containers).map((container) => container.stop()),
      );
      log('auth stack stopped');
    })();
    return stopping;
  };

  try {
    await createArtifactBucket(containers.minio);
    if (input.localOidc)
      localOidc = await startLocalOidcProvider({
        redirectUri: `${api.origin}/auth/oidc/local/callback`,
        ...(typeof input.localOidc === 'object' ? input.localOidc : {}),
      });

    if (input.documentTransportFault || input.distribution) {
      const inner = createServer();
      const innerPort = await new Promise<number>((resolve, reject) => {
        inner.once('error', reject);
        inner.listen(0, '127.0.0.1', () => {
          const port = (inner.address() as { port: number }).port;
          inner.close((error) => (error ? reject(error) : resolve(port)));
        });
      });
      documentTransportFault = await startDocumentTransportFaultProxy({
        publicPort: api.port,
        allProductSurfaces: input.distribution,
        backendOrigin: `http://127.0.0.1:${innerPort}`,
        webOrigin,
        nativeHandoff: input.nativeProvider === true && !!input.localOidc,
      });
    }

    const mailpitHost = containers.mailpit.getHost();
    const env = composeServerEnv({
      envExample: await readFile(
        join(SERVER_DIRECTORY, '.env.example'),
        'utf8',
      ),
      endpoints: {
        databaseUrl: containers.postgres.getConnectionUri(),
        redisUrl: containers.redis.getConnectionUrl(),
        s3: {
          endpoint: containers.minio.getConnectionUrl(),
          accessKey: minioUser,
          secretKey: minioPassword,
          bucket: ARTIFACT_BUCKET,
        },
        smtpUrl: `smtp://${mailpitHost}:${containers.mailpit.getMappedPort(MAILPIT_SMTP_PORT)}`,
      },
      apiPort: documentTransportFault?.backendPort ?? api.port,
      webOrigin,
      teams: input.teams,
      localOidcProvider: localOidc,
      nativeProvider: input.nativeProvider,
      secrets: {
        // The one secret the production start refuses to run without, even with zero OIDC
        // providers configured.
        AUTH_OIDC_STATE_SIGNING_KEY: randomSecret(32),
        ...(input.teams
          ? { INVITATION_DELIVERY_KEY: randomBytes(32).toString('hex') }
          : {}),
      },
    });

    operatorEnv = env;
    log(`starting the API server on ${api.origin}`);
    // Only the composed environment plus PATH: inheriting process.env would let a developer's
    // own server .env (or a stray DATABASE_URL) point this run at somebody else's data.
    // `detached` puts the server in its own process group so stop() can take its children too.
    child = spawn(SERVER_TSX, ['src/main/api.ts'], {
      cwd: SERVER_DIRECTORY,
      env: { ...env, PATH: process.env.PATH ?? '' },
      detached: true,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    if (child.pid !== undefined) {
      disarmExitGuard = killProcessGroupOnExit(child.pid);
    }
    const outputTail = captureOutput(child, (line) => {
      distribution?.record(line);
      log(line);
    });
    // An 'error' event with no listener would crash the whole WDIO launcher; record it so
    // the readiness loop reports it like any other failed start instead.
    child.once('error', (error) => {
      spawnErrors.push(error);
    });

    await waitUntilReady({
      apiOrigin: api.origin,
      webOrigin,
      child,
      outputTail,
      spawnErrors,
    });
    log('API server is ready');
    if (documentTransportFault) {
      process.env[DOCUMENT_FAULT_ORIGIN_ENV] =
        documentTransportFault.controlOrigin;
      process.env[DOCUMENT_FAULT_KEY_ENV] =
        documentTransportFault.capabilityKey;
    }
  } catch (error) {
    await stop();
    throw error;
  }

  const stack: RunningAuthStack = {
    async setProductEdition(userId, edition, revision) {
      if (!operatorEnv) throw Error('Test database is not initialized');
      const { stdout } = await promisify(execFile)(
        SERVER_TSX,
        [
          'scripts/set-product-edition.ts',
          '--user-id',
          userId,
          '--edition',
          edition,
          '--expected-revision',
          revision,
        ],
        {
          cwd: SERVER_DIRECTORY,
          env: { ...operatorEnv, PATH: process.env.PATH ?? '' },
        },
      );
      return productAccessSchema.parse(JSON.parse(stdout));
    },
    localOidc,
    documentTransportFault,
    apiOrigin: api.origin,
    webOrigin,
    mailpitApiOrigin: `http://${containers.mailpit.getHost()}:${containers.mailpit.getMappedPort(MAILPIT_HTTP_PORT)}`,
    stop,
  };
  distribution = await startDistributionControl({
    setNetwork: (available) => {
      if (!documentTransportFault?.setUnavailable)
        throw Error('Network proxy is unavailable');
      documentTransportFault.setUnavailable(!available);
    },
    provision: (edition) => provisionTestAccount(stack, { edition }),
    setEdition: (input) =>
      stack.setProductEdition!(input.userId, input.edition, input.revision),
  });
  process.env[DISTRIBUTION_ORIGIN_ENV] = distribution.origin;
  process.env[DISTRIBUTION_KEY_ENV] = distribution.key;
  return stack;
}
