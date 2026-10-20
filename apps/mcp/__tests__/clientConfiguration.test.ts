import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parse, stringify } from 'smol-toml';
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
    const connection = join(profile, name, 'connection.json');
    const results = await configureLocalClients(
      '/installed/mcp.mjs',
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
            '/installed/mcp.mjs',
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
    '/installed/mcp.mjs',
    '/first/connection.json',
    'crystal-dev-3011',
  );
  const before = await registrations();
  const results = await configureLocalClients(
    '/other/mcp.mjs',
    '/other/connection.json',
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
    ['crystal-dev-3011', 'crystal-dev-3111'].map((name) =>
      configureLocalClients(
        '/installed/mcp.mjs',
        join(profile, name, 'connection.json'),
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
          '/installed/mcp.mjs',
          '--stdio',
          '--connection',
          join(profile, 'crystal-dev-3011/connection.json'),
        ],
      },
      'crystal-dev-3111': {
        args: [
          '/installed/mcp.mjs',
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

test('renames the shared registration only for the same dev installation', async () => {
  const connection = join(profile, 'dev/connection.json');
  const entry = {
    command: process.execPath,
    args: ['/installed/mcp.mjs', '--stdio', '--connection', connection],
  };
  const otherInstallation = {
    command: process.execPath,
    args: [
      '/production/mcp.mjs',
      '--stdio',
      '--connection',
      '/production/connection.json',
    ],
  };
  const servers = {
    crystal: entry,
    'crystal-dev-4211': otherInstallation,
    other: { url: 'https://example.com/mcp' },
  };
  await writeFile(
    join(profile, '.codex/config.toml'),
    stringify({ mcp_servers: servers }),
  );
  for (const path of ['.claude.json', '.cursor/mcp.json'])
    await writeFile(
      join(profile, path),
      JSON.stringify({ mcpServers: servers }),
    );
  await configureLocalClients(
    '/installed/mcp.mjs',
    connection,
    'crystal-dev-3011',
  );
  for (const registered of await registrations()) {
    expect(registered).toEqual({
      'crystal-dev-4211': otherInstallation,
      other: { url: 'https://example.com/mcp' },
      'crystal-dev-3011': expect.objectContaining(entry),
    });
  }
});
