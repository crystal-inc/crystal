import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parse } from 'smol-toml';
import assert from 'node:assert/strict';
import { isJsonObject } from '@repo/api-contracts/mcp-host/relay';
import { configureLocalClients } from '../src/clientConfiguration';

let profile: string;

beforeEach(async () => {
  profile = await mkdtemp(join(tmpdir(), 'crystal-client-config-'));
  vi.stubEnv('HOME', profile);
  vi.stubEnv('CODEX_HOME', join(profile, '.codex'));
  vi.stubEnv('CLAUDE_CONFIG_DIR', profile);
  await mkdir(join(profile, '.codex'));
  await mkdir(join(profile, '.cursor'));
  await writeFile(join(profile, '.claude.json'), '{}');
});

afterEach(async () => {
  vi.unstubAllEnvs();
  await rm(profile, { recursive: true, force: true });
});

/** A file that exists, so its registration counts as a live installation. */
async function present(path: string) {
  await mkdir(join(path, '..'), { recursive: true });
  await writeFile(path, '');
  return path;
}
/** A launcher path inside the profile: `/installed/mcp.mjs` → `<profile>/installed/mcp.mjs`. */
async function launcher(path: string) {
  return present(join(profile, path));
}

async function registrations() {
  return [
    parse(await readFile(join(profile, '.codex/config.toml'), 'utf8'))
      .mcp_servers,
    ...(await Promise.all(
      ['.claude.json', '.cursor/mcp.json'].map(async (path) => {
        const config: unknown = JSON.parse(
          await readFile(join(profile, path), 'utf8'),
        );
        assert.ok(isJsonObject(config));
        return config.mcpServers;
      }),
    )),
  ];
}

test('production and multiple dev apps keep their own registrations on every client', async () => {
  for (const name of [
    'crystal',
    'crystal-dev-3011',
    'crystal-dev-4211',
    'crystal-dev-wabc123',
  ]) {
    const connection = await present(join(profile, name, 'connection.json'));
    const results = await configureLocalClients(
      await launcher('/installed/mcp.mjs'),
      connection,
      name,
    );
    expect(results.map(({ status }) => status)).toEqual([
      'configured',
      'configured',
      'configured',
    ]);
  }
  for (const servers of await registrations()) {
    for (const name of [
      'crystal',
      'crystal-dev-3011',
      'crystal-dev-4211',
      'crystal-dev-wabc123',
    ]) {
      expect(servers).toMatchObject({
        [name]: {
          args: [
            join(profile, '/installed/mcp.mjs'),
            '--stdio',
            '--connection',
            join(profile, name, 'connection.json'),
          ],
        },
      });
    }
  }
});

test('a registration owned by another installation is left unchanged', async () => {
  await configureLocalClients(
    await launcher('/installed/mcp.mjs'),
    await present(join(profile, 'first/connection.json')),
    'crystal-dev-3011',
  );
  const before = await registrations();
  const results = await configureLocalClients(
    await launcher('/other/mcp.mjs'),
    await present(join(profile, 'other/connection.json')),
    'crystal-dev-3011',
  );
  expect(results.map(({ status }) => status)).toEqual([
    'conflict',
    'conflict',
    'conflict',
  ]);
  expect(await registrations()).toEqual(before);
});

test('concurrent dev registrations keep both entries and unrelated settings', async () => {
  await writeFile(
    join(profile, '.codex/config.toml'),
    '# Preserve this comment\nmodel = "test-model"\n',
  );
  const results = await Promise.all(
    ['crystal-dev-3011', 'crystal-dev-3111'].map(async (name) =>
      configureLocalClients(
        await launcher('/installed/mcp.mjs'),
        await present(join(profile, name, 'connection.json')),
        name,
      ),
    ),
  );
  for (const result of results)
    expect(result.map(({ status }) => status)).toEqual([
      'configured',
      'configured',
      'configured',
    ]);
  for (const servers of await registrations()) {
    expect(servers).toMatchObject({
      'crystal-dev-3011': {
        args: [
          join(profile, '/installed/mcp.mjs'),
          '--stdio',
          '--connection',
          join(profile, 'crystal-dev-3011/connection.json'),
        ],
      },
      'crystal-dev-3111': {
        args: [
          join(profile, '/installed/mcp.mjs'),
          '--stdio',
          '--connection',
          join(profile, 'crystal-dev-3111/connection.json'),
        ],
      },
    });
  }
  const config = await readFile(join(profile, '.codex/config.toml'), 'utf8');
  expect(config).toContain('# Preserve this comment');
  expect(parse(config).model).toBe('test-model');
});

test('refreshes only the named installation when its bundled runtime changes', async () => {
  const devConnection = await present(join(profile, 'dev/connection.json'));
  const productionConnection = await present(
    join(profile, 'production/connection.json'),
  );
  await configureLocalClients(
    await launcher('/installed/mcp.mjs'),
    devConnection,
    'crystal-dev-3011',
  );
  await configureLocalClients(
    await launcher('/production/mcp.mjs'),
    productionConnection,
    'crystal',
  );
  const results = await configureLocalClients(
    await launcher('/updated/mcp.mjs'),
    devConnection,
    'crystal-dev-3011',
  );
  expect(results.map(({ status }) => status)).toEqual([
    'configured',
    'configured',
    'configured',
  ]);
  for (const servers of await registrations()) {
    expect(servers).toMatchObject({
      'crystal-dev-3011': {
        args: [
          await launcher('/updated/mcp.mjs'),
          '--stdio',
          '--connection',
          devConnection,
        ],
      },
      crystal: {
        args: [
          await launcher('/production/mcp.mjs'),
          '--stdio',
          '--connection',
          productionConnection,
        ],
      },
    });
  }
});

test('prunes Crystal registrations whose installation is gone and keeps everything else', async () => {
  const live = await launcher('/live/mcp.mjs');
  const liveConnection = await present(join(profile, 'live/connection.json'));
  await configureLocalClients(live, liveConnection, 'crystal-dev-3111');
  // A deleted dev app: its launcher is gone, its data directory remains.
  const deletedApp = await launcher('/deleted-app/mcp.mjs');
  await configureLocalClients(
    deletedApp,
    await present(join(profile, 'deleted-app/connection.json')),
    'crystal-dev-3211',
  );
  // A dev slot whose data directory was removed.
  await configureLocalClients(
    await launcher('/deleted-data/mcp.mjs'),
    await present(join(profile, 'deleted-data/data/connection.json')),
    'crystal-dev-3311',
  );
  // An entry the user wrote under a Crystal-like name, and an unrelated one.
  const userEntry = { command: '/nowhere/node', args: ['/nowhere/server.js'] };
  await writeFile(
    join(profile, '.codex/config.toml'),
    (await readFile(join(profile, '.codex/config.toml'), 'utf8')) +
      '\n[mcp_servers.crystal-mine]\ncommand = "/nowhere/node"\nargs = ["/nowhere/server.js"]\n\n[mcp_servers.other]\nurl = "https://example.com/mcp"\n',
  );
  for (const path of ['.claude.json', '.cursor/mcp.json']) {
    const config = JSON.parse(await readFile(join(profile, path), 'utf8'));
    config.mcpServers['crystal-mine'] = userEntry;
    config.mcpServers.other = { url: 'https://example.com/mcp' };
    await writeFile(join(profile, path), JSON.stringify(config));
  }
  await rm(deletedApp);
  await rm(join(profile, 'deleted-data/data'), { recursive: true });

  const results = await configureLocalClients(
    await launcher('/production/mcp.mjs'),
    await present(join(profile, 'production/connection.json')),
    'crystal',
  );
  expect(results.map(({ status }) => status)).toEqual([
    'configured',
    'configured',
    'configured',
  ]);
  for (const servers of await registrations()) {
    assert.ok(isJsonObject(servers));
    expect(Object.keys(servers).sort()).toEqual([
      'crystal',
      'crystal-dev-3111',
      'crystal-mine',
      'other',
    ]);
    expect(servers['crystal-dev-3111']).toMatchObject({
      args: [live, '--stdio', '--connection', liveConnection],
    });
    expect(servers['crystal-mine']).toMatchObject(userEntry);
  }
  expect(
    await readFile(join(profile, '.codex/config.toml'), 'utf8'),
  ).not.toContain('crystal-dev-3211');
});
