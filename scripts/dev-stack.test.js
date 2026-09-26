import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createServer } from 'node:net';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import {
  currentDevStack,
  describeDevStack,
  devStack,
  devStackEnv,
  findFreeSlot,
  nativeDevIdentifier,
  parseSlotArgument,
  requireFreePort,
  resolveLauncherStack,
  runCli,
  serverEnv,
} from './dev-stack.js';

async function listen(host, port = 0) {
  const server = createServer();
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen({ host, port }, resolve);
  });
  const address = server.address();
  assert.ok(address && typeof address !== 'string');
  return { server, port: address.port };
}

const close = (server) => new Promise((resolve) => server.close(resolve));

test('slot 0 reproduces the historical dev stack', () => {
  assert.deepEqual(devStack(0), {
    slot: 0,
    apiPort: 3011,
    apiOrigin: 'http://localhost:3011',
    nativePort: 5172,
    nativeOrigin: 'http://localhost:5172',
    webPort: 5173,
    webOrigin: 'http://localhost:5173',
    nativeAuthScheme: 'crystal-auth-dev-s0',
    nativeAppName: 'Crystal Dev 3011',
  });
  assert.equal(
    nativeDevIdentifier(devStack(0), 'com.crystal.design'),
    'com.crystal.design.dev.s0',
  );
});

test('each slot moves every port by 100', () => {
  const stack = devStack(1);
  assert.deepEqual(
    [stack.apiPort, stack.nativePort, stack.webPort],
    [3111, 5272, 5273],
  );
  assert.equal(
    describeDevStack(stack, 'native'),
    '[native:dev] slot 1 · API :3111 · frontend :5272 · app "Crystal Dev 3111"',
  );
  assert.equal(
    describeDevStack(stack, 'web'),
    '[web:dev] slot 1 · API :3111 · frontend :5273',
  );
  assert.throws(() => devStack(-1), /slot must be an integer/);
  assert.throws(() => devStack(20), /slot must be an integer/);
});

test('children read the handed-down stack and fall back to slot 0', () => {
  assert.deepEqual(currentDevStack({}), devStack(0));
  assert.deepEqual(currentDevStack(devStackEnv(devStack(3))), devStack(3));
  assert.throws(
    () => currentDevStack({ CRYSTAL_DEV_STACK: '{"slot":1,"apiPort":9999}' }),
    /set internally/,
  );
  assert.throws(
    () => currentDevStack({ CRYSTAL_DEV_STACK: 'nope' }),
    /set internally/,
  );
});

test('parses --slot in both spellings and rejects junk', () => {
  assert.equal(parseSlotArgument([]), undefined);
  assert.equal(parseSlotArgument(['--slot', '2']), 2);
  assert.equal(parseSlotArgument(['--slot=4', '--other']), 4);
  assert.throws(
    () => parseSlotArgument(['--slot', 'x']),
    /non-negative integer/,
  );
  assert.throws(() => parseSlotArgument(['--slot']), /non-negative integer/);
});

test('server env derives every origin-bound value from one stack', () => {
  const providers = JSON.stringify([
    {
      provider: 'local',
      redirectUri: 'http://localhost:3011/auth/oidc/local/callback',
      clientId: 'crystal-local',
    },
    { provider: 'google', redirectUri: 'https://example.test/cb' },
  ]);
  const native = serverEnv(devStack(1), 'native', {
    AUTH_OIDC_PROVIDERS_JSON: providers,
  });
  assert.deepEqual(native, {
    PORT: '3111',
    BIND_ADDRESS: '127.0.0.1',
    CORS_ORIGINS: 'http://localhost:5272',
    AUTH_APP_CONFIRM_URL: 'http://localhost:5272/auth/confirm',
    AUTH_APP_RESET_URL: 'http://localhost:5272/auth/reset',
    LOCAL_DOCUMENT_PROVISIONING_TENANT_ID: 'tenant-local-1',
    AUTH_NATIVE_ORIGINS: 'tauri://localhost',
    AUTH_NATIVE_REDIRECT_URI: 'crystal-auth-dev-s1://callback',
    AUTH_OIDC_INSECURE_LOOPBACK_COOKIES: 'true',
    AUTH_OIDC_PROVIDERS_JSON: JSON.stringify([
      {
        provider: 'local',
        redirectUri: 'http://localhost:3111/auth/oidc/local/callback',
        clientId: 'crystal-local',
      },
      { provider: 'google', redirectUri: 'https://example.test/cb' },
    ]),
    CRYSTAL_DEV_STACK: JSON.stringify(devStack(1)),
  });
  const web = serverEnv(devStack(0), 'web', {});
  assert.equal(web.CORS_ORIGINS, 'http://localhost:5173');
  assert.equal(web.AUTH_APP_RESET_URL, 'http://localhost:5173/auth/reset');
  assert.equal('AUTH_NATIVE_ORIGINS' in web, false);
  assert.equal('AUTH_OIDC_PROVIDERS_JSON' in web, false);
});

test('shell output round-trips through a POSIX shell, quotes included', () => {
  const env = {
    AUTH_OIDC_PROVIDERS_JSON: `[{"provider":"local","note":"it's $HOME \`x\`"}]`,
  };
  const script = runCli(['shell', '--mode', 'native', '--slot', '2'], env);
  const printed = execFileSync(
    '/bin/sh',
    [
      '-c',
      `${script}printf '%s\\n' "$PORT" "$AUTH_OIDC_PROVIDERS_JSON" "$CRYSTAL_DEV_STACK"`,
    ],
    { encoding: 'utf8', env: { PATH: process.env.PATH } },
  ).split('\n');
  assert.equal(printed[0], '3211');
  assert.deepEqual(JSON.parse(printed[1]), [
    {
      provider: 'local',
      note: "it's $HOME `x`",
      redirectUri: 'http://localhost:3211/auth/oidc/local/callback',
    },
  ]);
  assert.deepEqual(JSON.parse(printed[2]), devStack(2));
});

test('the shell command follows the launcher and never probes', () => {
  const handedDown = devStackEnv(devStack(5));
  assert.match(
    runCli(['shell', '--mode', 'web'], handedDown),
    /export PORT='3511'/,
  );
  assert.match(runCli(['shell', '--mode', 'web'], {}), /export PORT='3011'/);
  assert.throws(
    () => runCli(['shell', '--mode', 'web', '--slot', '1'], handedDown),
    /disagrees/,
  );
  assert.throws(() => runCli(['shell', '--mode', 'ios'], {}), /native or web/);
  assert.throws(() => runCli(['other', '--mode', 'web'], {}), /Usage/);
  assert.equal(
    runCli(['describe', '--mode', 'native', '--slot', '1'], {}),
    '[native:dev] slot 1 · API :3111 · frontend :5272 · app "Crystal Dev 3111"\n',
  );
});

test('runs as a CLI', () => {
  const output = execFileSync(
    process.execPath,
    [
      fileURLToPath(new URL('./dev-stack.js', import.meta.url)),
      'describe',
      '--mode',
      'web',
    ],
    { encoding: 'utf8', env: { PATH: process.env.PATH } },
  );
  assert.equal(output, '[web:dev] slot 0 · API :3011 · frontend :5173\n');
});

test('auto slot skips a slot whose API or frontend port is busy', async () => {
  const busy = new Set([3011, 5273]);
  const isFree = async (port) => !busy.has(port);
  assert.equal((await findFreeSlot('native', isFree)).slot, 1);
  assert.equal((await findFreeSlot('web', isFree)).slot, 2);
  await assert.rejects(
    findFreeSlot('web', async () => false),
    /No free dev-stack slot/,
  );
});

test('a forced slot whose ports are busy fails clearly', async (t) => {
  const stack = devStack(19);
  const { server } = await listen('127.0.0.1', stack.apiPort).catch(() => ({
    server: undefined,
  }));
  if (server === undefined) {
    t.skip(`port ${stack.apiPort} is already in use on this machine`);
    return;
  }
  t.after(() => close(server));
  await assert.rejects(
    resolveLauncherStack('native', 19),
    /Slot 19 is busy: port 4911 is occupied/,
  );
});

for (const host of ['127.0.0.1', '::1']) {
  test(`rejects an occupied localhost port on ${host}`, async (t) => {
    const { server, port } = await listen(host);
    t.after(() => close(server));
    await assert.rejects(requireFreePort(port), /occupied/);
    assert.equal(
      server.listening,
      true,
      'preflight must leave the existing session alone',
    );
  });
}

test('allows a port after the previous listener has closed', async () => {
  const { server, port } = await listen('127.0.0.1');
  await close(server);
  await requireFreePort(port);
});
