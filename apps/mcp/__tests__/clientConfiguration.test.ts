import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import {
  chmod,
  lstat,
  mkdtemp,
  mkdir,
  readFile,
  readdir,
  rm,
  symlink,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { parse as parseJsonc } from 'jsonc-parser';
import { parse } from 'smol-toml';
import {
  MCP_SETUP_CLIENTS,
  type McpSetupClient,
} from '@repo/api-contracts/mcp-host/client-setup';
import { parse as parseYaml } from 'yaml';
import {
  configureLocalClients,
  disconnectLocalClient,
  followLocalClientAddresses,
  inspectLocalClients,
  localServerEntry,
} from '../src/clientConfiguration';
import { commandDirectories } from '@repo/shared/node/command-directories';
import { installEvidence } from '../src/clientCatalog';

let profile: string;
const CLI_CLIENTS: readonly McpSetupClient[] = [
  'claude-code',
  'codex',
  'cursor',
];
const ORIGIN = 'http://127.0.0.1:23589';
const support = () => join(profile, 'Library/Application Support');
const runOn = (platform: NodeJS.Platform) =>
  vi.spyOn(process, 'platform', 'get').mockReturnValue(platform);

beforeEach(async () => {
  runOn('darwin');
  profile = await mkdtemp(join(tmpdir(), 'crystal-client-config-'));
  vi.stubEnv('HOME', profile);
  vi.stubEnv('CODEX_HOME', join(profile, '.codex'));
  vi.stubEnv('CLAUDE_CONFIG_DIR', profile);
  vi.stubEnv('XDG_CONFIG_HOME', join(profile, '.config'));
  vi.stubEnv('COPILOT_HOME', join(profile, '.copilot'));
  vi.stubEnv('VIBE_HOME', join(profile, '.vibe'));
  vi.stubEnv('QWEN_HOME', join(profile, '.qwen'));
  vi.stubEnv('GROK_HOME', '');
  for (const key of [
    'AUTOHAND_CONFIG',
    'AUTOHAND_HOME',
    'DIMCODE_HOME',
    'JUNIE_HOME',
    'KIMCHI_CODING_AGENT_DIR',
    'MINIMAX_DATA_DIR',
    'SIGIT_CONFIG_DIR',
  ])
    vi.stubEnv(key, '');
  await mkdir(join(profile, '.codex'));
  await mkdir(join(profile, '.cursor'));
  await writeFile(join(profile, '.claude.json'), '{}');
  await present('claude-code', 'codex', 'cursor');
});

/** This test's Mac: its own Applications folder and CLI directory, nothing of the real one. */
const places = (...applications: string[]) => ({
  applications: [join(profile, 'Applications'), ...applications],
  commands: [join(profile, 'bin')],
});

/** Install the apps themselves: each one's CLI, else its bundle, else a path only it creates. */
async function present(...clients: McpSetupClient[]) {
  await mkdir(join(profile, 'bin'), { recursive: true });
  for (const client of clients) {
    const { apps, commands, owned } = installEvidence()[client];
    if (commands?.[0]) {
      await writeFile(join(profile, 'bin', commands[0]), '#!/bin/sh\n');
      await chmod(join(profile, 'bin', commands[0]), 0o755);
    } else if (apps?.[0])
      await mkdir(join(profile, 'Applications', `${apps[0]}.app`), {
        recursive: true,
      });
    else if (owned?.[0]) await mkdir(owned[0], { recursive: true });
  }
}

afterEach(async () => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  await rm(profile, { recursive: true, force: true });
});

const connectionFor = (name: string) => join(profile, name, 'connection.json');
const entryFor = (
  name: string,
  origin = ORIGIN,
  entrypoint = '/installed/mcp.mjs',
) => localServerEntry(entrypoint, connectionFor(name), name, origin);

async function add(
  name: string,
  clients: readonly McpSetupClient[] | 'existing' = CLI_CLIENTS,
  origin?: string,
) {
  return configureLocalClients(
    entryFor(name, origin),
    connectionFor(name),
    clients,
    places(),
  );
}

const readJson = async (path: string) =>
  JSON.parse(await readFile(path, 'utf8'));
const codexServers = async () =>
  parse(await readFile(join(profile, '.codex/config.toml'), 'utf8'))
    .mcp_servers as Record<string, unknown>;
const claudeServers = async () =>
  (await readJson(join(profile, '.claude.json'))).mcpServers as Record<
    string,
    unknown
  >;
const cursorServers = async () =>
  (await readJson(join(profile, '.cursor/mcp.json'))).mcpServers as Record<
    string,
    unknown
  >;

test('production and dev apps keep their own entries side by side', async () => {
  expect((await add('crystal')).map(({ status }) => status)).toEqual([
    'configured',
    'configured',
    'configured',
  ]);
  const url = `${ORIGIN}/mcp`;
  expect((await claudeServers()).crystal).toEqual({ type: 'http', url });
  expect((await codexServers()).crystal).toEqual({ url });
  expect((await cursorServers()).crystal).toEqual({ url });
  await add('crystal-dev-3111', CLI_CLIENTS, 'http://127.0.0.1:23591');
  for (const servers of [
    await claudeServers(),
    await codexServers(),
    await cursorServers(),
  ]) {
    expect(servers).toMatchObject({
      crystal: expect.objectContaining({ url: `${ORIGIN}/mcp` }),
      'crystal-dev-3111': expect.objectContaining({
        url: 'http://127.0.0.1:23591/mcp',
      }),
    });
  }
});

test('adds Crystal only to the clients chosen', async () => {
  expect(await add('crystal', ['codex'])).toEqual([
    { client: 'codex', status: 'configured' },
  ]);
  expect(await readJson(join(profile, '.claude.json'))).toEqual({});
  await expect(readFile(join(profile, '.cursor/mcp.json'))).rejects.toThrow();
});

test.each([
  {
    client: 'cursor',
    file: '.cursor/mcp.json',
    settings:
      '{\n  // keep this\n  "mcpServers": {"other": {"url": "https://example.test/mcp"}}\n}\n',
    parse: (text: string) => parseJsonc(text),
  },
  {
    client: 'codex',
    file: '.codex/config.toml',
    settings:
      '# keep this\n[mcp_servers.other]\nurl = "https://example.test/mcp"\n',
    parse: (text: string) => parse(text),
  },
  {
    client: 'vibe',
    file: '.vibe/config.toml',
    settings:
      '# keep this\n[[mcp_servers]]\nname = "other"\nurl = "https://example.test/mcp"\n' +
      '[[mcp_servers]]\nname = "other"\nurl = "https://another.example.test/mcp"\n',
    parse: (text: string) => parse(text),
  },
  {
    client: 'goose',
    file: '.config/goose/config.yaml',
    settings:
      '# keep this\nextensions:\n  other:\n    uri: https://example.test/mcp\n',
    parse: (text: string) => parseYaml(text),
  },
] as const)(
  'disconnects only this Crystal installation from $client',
  async ({ client, file, settings, parse: parseFile }) => {
    const path = join(profile, file);
    await mkdir(dirname(path), { recursive: true });
    await writeFile(path, settings);
    await present(client);
    const otherBuild = 'crystal-dev-3211';
    await add(otherBuild, [client], 'http://127.0.0.1:23597');
    const before = parseFile(await readFile(path, 'utf8'));
    expect(await add('crystal', [client])).toEqual([
      { client, status: 'configured' },
    ]);
    // The recorded config can point to an older relay address.
    await disconnectLocalClient(
      entryFor('crystal', 'http://127.0.0.1:23598'),
      connectionFor('crystal'),
      client,
    );
    await add('crystal', 'existing');
    const after = await readFile(path, 'utf8');
    expect(parseFile(after)).toEqual(before);
    expect(after).toContain('keep this');
    await disconnectLocalClient(
      entryFor('crystal'),
      connectionFor('crystal'),
      client,
    );
    expect(await readFile(path, 'utf8')).toBe(after);
  },
);

test('disconnect refuses an unrelated server occupying this installation’s name', async () => {
  const path = join(profile, '.cursor/mcp.json');
  const config =
    '{"mcpServers":{"crystal":{"url":"https://example.test/mcp"}}}';
  await writeFile(path, config);
  await expect(
    disconnectLocalClient(
      entryFor('crystal'),
      connectionFor('crystal'),
      'cursor',
    ),
  ).rejects.toThrow('MCP_CLIENT_CONFIGURATION_CONFLICT');
  expect(await readFile(path, 'utf8')).toBe(config);
});

test.each([false, true])(
  'disconnect preserves neighboring JSONC comments (trailing comma: %s)',
  async (trailingComma) => {
    const path = join(profile, '.cursor/mcp.json');
    await writeFile(
      path,
      [
        '{ "mcpServers": {',
        '  "other": {"url":"https://example.test/mcp"}, // other server',
        '  // Section note',
        `  "crystal": {"url":"${ORIGIN}/mcp"}${trailingComma ? ',' : ''} // Final note`,
        '} }',
      ].join('\n'),
    );
    await disconnectLocalClient(
      entryFor('crystal'),
      connectionFor('crystal'),
      'cursor',
    );
    const next = await readFile(path, 'utf8');
    expect(parseJsonc(next, [], { allowTrailingComma: true })).toEqual({
      mcpServers: { other: { url: 'https://example.test/mcp' } },
    });
    for (const comment of [
      '// other server',
      '// Section note',
      '// Final note',
    ])
      expect(next).toContain(comment);
  },
);

test.each([false, true])(
  'preserves ambiguous TOML server names in either order (own entry first: %s)',
  async (ownFirst) => {
    const path = join(profile, '.vibe/config.toml');
    await mkdir(dirname(path));
    await present('vibe');
    const entries = [
      '[[mcp_servers]]\nname = "crystal"\nurl = "https://example.test/mcp"\n',
      `[[mcp_servers]]\nname = "crystal"\nurl = "${ORIGIN}/mcp"\n`,
    ];
    const config = (ownFirst ? entries.reverse() : entries).join('');
    await writeFile(path, config);
    const inspected = await inspectLocalClients(
      entryFor('crystal'),
      connectionFor('crystal'),
      places(),
    );
    expect(inspected.find(({ client }) => client === 'vibe')?.status).toBe(
      'conflict',
    );
    await expect(
      disconnectLocalClient(
        entryFor('crystal'),
        connectionFor('crystal'),
        'vibe',
      ),
    ).rejects.toThrow('MCP_CLIENT_CONFIGURATION_CONFLICT');
    expect(await add('crystal', ['vibe'])).toEqual([
      { client: 'vibe', status: 'conflict' },
    ]);
    await add('crystal', 'existing', 'http://127.0.0.1:23590');
    expect(await readFile(path, 'utf8')).toBe(config);
  },
);

test('adding to a TOML file keeps an ambiguous stale registration elsewhere in the file', async () => {
  const path = join(profile, '.vibe/config.toml');
  await mkdir(dirname(path));
  await present('vibe');
  const config =
    '[[mcp_servers]]\nname = "crystal-dev-3111"\nurl = "https://example.test/mcp"\n' +
    '[[mcp_servers]]\nname = "crystal-dev-3111"\ncommand = "/removed/node"\n' +
    'args = ["/removed/mcp.mjs", "--stdio", "--connection", "/removed/connection.json"]\n';
  await writeFile(path, config);
  expect(await add('crystal', ['vibe'])).toEqual([
    { client: 'vibe', status: 'configured' },
  ]);
  const written = await readFile(path, 'utf8');
  expect(written).toContain(config);
  expect(written).toContain('name = "crystal"');
});

test('preserves repeated JSONC server keys even when both point to Crystal', async () => {
  const path = join(profile, '.cursor/mcp.json');
  const config =
    '{"mcpServers": {\n' +
    `  "crystal": {"url": "${ORIGIN}/mcp"},\n` +
    '  "crystal": {"url": "http://127.0.0.1:23590/mcp"},\n' +
    '}}\n';
  await writeFile(path, config);
  const results = await inspectLocalClients(
    entryFor('crystal'),
    connectionFor('crystal'),
    places(),
  );
  expect(results.find(({ client }) => client === 'cursor')?.status).toBe(
    'conflict',
  );
  expect(await add('crystal', ['cursor'])).toEqual([
    { client: 'cursor', status: 'conflict' },
  ]);
  await expect(
    disconnectLocalClient(
      entryFor('crystal'),
      connectionFor('crystal'),
      'cursor',
    ),
  ).rejects.toThrow('MCP_CLIENT_CONFIGURATION_CONFLICT');
  expect(await readFile(path, 'utf8')).toBe(config);
});

test('never overwrites a name that is not this Crystal', async () => {
  await writeFile(
    join(profile, '.cursor/mcp.json'),
    JSON.stringify({
      mcpServers: { crystal: { url: 'https://example.com/mcp' } },
    }),
  );
  await writeFile(
    join(profile, '.claude.json'),
    JSON.stringify({ mcpServers: { crystal: { command: 'someone-else' } } }),
  );
  const results = await add('crystal');
  expect(results).toEqual([
    { client: 'claude-code', status: 'conflict' },
    { client: 'codex', status: 'configured' },
    { client: 'cursor', status: 'conflict' },
  ]);
  expect((await cursorServers()).crystal).toEqual({
    url: 'https://example.com/mcp',
  });
});

test('keeps unrelated settings and comments, also under concurrent dev registrations', async () => {
  await writeFile(
    join(profile, '.codex/config.toml'),
    '# Preserve this comment\nmodel = "test-model"\n',
  );
  await Promise.all(
    ['crystal-dev-3011', 'crystal-dev-3111'].map((name) => add(name)),
  );
  expect(Object.keys(await codexServers()).sort()).toEqual([
    'crystal-dev-3011',
    'crystal-dev-3111',
  ]);
  const config = await readFile(join(profile, '.codex/config.toml'), 'utf8');
  expect(config).toContain('# Preserve this comment');
  expect(parse(config).model).toBe('test-model');
});

test('every start moves an older stdio entry onto the address, and adds nothing new', async () => {
  // What earlier builds wrote: the runtime and the bridge script, by path.
  const legacy = {
    command: '/old/node/24.22.3/bin/node',
    args: ['/old/mcp.mjs', '--stdio', '--connection', connectionFor('crystal')],
  };
  await writeFile(
    join(profile, '.claude.json'),
    JSON.stringify({ mcpServers: { crystal: legacy } }),
  );
  await writeFile(
    join(profile, '.codex/config.toml'),
    '[mcp_servers.crystal]\ncommand = "/old/node"\nargs = ["/old/mcp.mjs", "--stdio", "--connection", "/someone/else.json"]\n',
  );
  await followLocalClientAddresses(
    entryFor('crystal'),
    connectionFor('crystal'),
  );
  expect((await claudeServers()).crystal).toEqual(legacy);
  expect(await add('crystal', 'existing')).toEqual([
    { client: 'claude-code', status: 'configured' },
  ]);
  expect((await claudeServers()).crystal).toEqual({
    type: 'http',
    url: `${ORIGIN}/mcp`,
  });
  // Another installation's bridge under this name is not ours to move.
  expect((await codexServers()).crystal).toMatchObject({
    command: '/old/node',
  });
  await expect(readFile(join(profile, '.cursor/mcp.json'))).rejects.toThrow();
  // A relay that moved ports takes its entries along; with nothing to change, nothing is written.
  expect(await add('crystal', 'existing', 'http://127.0.0.1:23600')).toEqual([
    { client: 'claude-code', status: 'configured' },
  ]);
  expect(await add('crystal', 'existing', 'http://127.0.0.1:23600')).toEqual(
    [],
  );
});

test('startup restores a staged worker registration and keeps user settings', async () => {
  const name = 'crystal-dev-3211';
  const directory = join(support(), 'Claude');
  const path = join(directory, 'claude_desktop_config.json');
  const runtime = join(
    support(),
    'com.crystal.design/runtimes/node/26.13.1/aarch64/bin/node',
  );
  const script = '/tmp/crystal-mcp-worker-aBc123/mcp-worker.mjs';
  const broken = {
    command: runtime,
    args: [script, '--stdio', '--connection', connectionFor(name)],
    disabled: true,
  };
  await mkdir(directory, { recursive: true });
  const seed = async (entry: typeof broken) =>
    writeFile(
      path,
      JSON.stringify({
        mcpServers: { [name]: entry, other: { command: 'untouched' } },
      }),
    );
  for (const foreign of [
    { ...broken, command: '/other/node' },
    {
      ...broken,
      args: [script.replace('/tmp/', '/custom/'), ...broken.args.slice(1)],
    },
    { ...broken, args: [...broken.args, '--custom'] },
    { ...broken, args: [...broken.args.slice(0, 3), connectionFor('crystal')] },
    { ...broken, args: ['/tmp/other/mcp-worker.mjs', ...broken.args.slice(1)] },
  ]) {
    await seed(foreign);
    expect(await add(name, 'existing')).toEqual([]);
    expect((await readJson(path)).mcpServers[name]).toEqual(foreign);
  }
  await seed(broken);
  expect(await add(name, 'existing')).toEqual([
    { client: 'claude-desktop', status: 'configured' },
  ]);
  const { command, args } = entryFor(name);
  expect(await readJson(path)).toEqual({
    mcpServers: {
      [name]: { command, args, disabled: true },
      other: { command: 'untouched' },
    },
  });
  expect(await add(name, 'existing')).toEqual([]);
});

test('gives Claude’s desktop app the bridge through the bundle launcher, and the rest the address', async () => {
  await mkdir(join(support(), 'Claude'), { recursive: true });
  await mkdir(join(support(), 'Code/User'), { recursive: true });
  await mkdir(join(profile, '.codeium/windsurf'), { recursive: true });
  await mkdir(join(profile, '.gemini'), { recursive: true });
  await present('claude-desktop', 'vscode', 'windsurf', 'gemini');
  await writeFile(
    join(support(), 'Code/User/mcp.json'),
    JSON.stringify({ servers: { other: { command: 'other' } }, inputs: [] }),
  );
  await writeFile(
    join(profile, '.gemini/settings.json'),
    JSON.stringify({ theme: 'dark' }),
  );
  const bundle = join(profile, 'Crystal.app/Contents/Resources/local-ai');
  await mkdir(join(bundle, 'bin'), { recursive: true });
  await writeFile(join(bundle, 'bin/node'), '#!/bin/sh\n');
  await chmod(join(bundle, 'bin/node'), 0o755);
  const entry = entryFor('crystal', ORIGIN, join(bundle, 'mcp.mjs'));
  expect(entry.command).toBe(join(bundle, 'bin/node'));
  expect(
    await configureLocalClients(
      entry,
      connectionFor('crystal'),
      ['claude-desktop', 'vscode', 'gemini', 'windsurf'],
      places(),
    ),
  ).toEqual([
    { client: 'claude-desktop', status: 'configured' },
    { client: 'vscode', status: 'configured' },
    { client: 'gemini', status: 'configured' },
    { client: 'windsurf', status: 'configured' },
  ]);
  const url = `${ORIGIN}/mcp`;
  expect(
    await readJson(join(support(), 'Claude/claude_desktop_config.json')),
  ).toEqual({
    mcpServers: { crystal: { command: entry.command, args: entry.args } },
  });
  expect(await readJson(join(support(), 'Code/User/mcp.json'))).toEqual({
    servers: { other: { command: 'other' }, crystal: { type: 'http', url } },
    inputs: [],
  });
  expect(await readJson(join(profile, '.gemini/settings.json'))).toEqual({
    theme: 'dark',
    mcpServers: { crystal: { httpUrl: url } },
  });
  expect(
    await readJson(join(profile, '.codeium/windsurf/mcp_config.json')),
  ).toEqual({
    mcpServers: { crystal: { serverUrl: url } },
  });
});

test('inspection finds the installed apps, what each holds, and the apps that run on them', async () => {
  const applications = join(profile, 'Apps');
  await mkdir(join(applications, 'Conductor.app'), { recursive: true });
  await mkdir(join(applications, 'Codex.app'), { recursive: true });
  // An installed T3 Code bundle does not establish that it loads these settings.
  await mkdir(join(applications, 'T3 Code (Alpha).app'), { recursive: true });
  await mkdir(join(support(), 'Code/User'), { recursive: true });
  await present('vscode');
  // A configuration Crystal cannot read is reported, never rewritten.
  await writeFile(join(support(), 'Code/User/mcp.json'), '{ "servers": ');
  await add('crystal', ['codex'], 'http://127.0.0.1:23600');
  await writeFile(
    join(profile, '.cursor/mcp.json'),
    JSON.stringify({ mcpServers: { crystal: { command: 'someone-else' } } }),
  );
  const entry = entryFor('crystal');
  const found = {
    'claude-code': {
      installed: true,
      status: 'absent',
      via: ['Conductor'],
    },
    codex: {
      installed: true,
      status: 'outdated',
      via: ['Codex app', 'Conductor'],
    },
    cursor: { installed: true, status: 'conflict', via: [] },
    vscode: { installed: true, status: 'failed', via: [] },
  } as const;
  // Every client the catalogue knows is reported, in its order; the others are not on this Mac.
  expect(
    await inspectLocalClients(
      entry,
      connectionFor('crystal'),
      places(applications),
    ),
  ).toMatchObject(
    MCP_SETUP_CLIENTS.map((client) => ({
      client,
      ...(client in found
        ? found[client as keyof typeof found]
        : { installed: false, status: 'absent', via: [] }),
    })),
  );
  expect(
    await configureLocalClients(
      entry,
      connectionFor('crystal'),
      ['windsurf'],
      places(),
    ),
  ).toEqual([{ client: 'windsurf', status: 'not-installed' }]);
});

// The Copilot CLI, opencode and Qwen Code entries are what `copilot mcp add --transport http`
// (1.0.119), `opencode mcp add --url` (1.19.6) and `qwen mcp add --transport http` (0.29.3) write.
test('adds the address to Antigravity, Kiro, Copilot CLI, Cline, opencode, Qwen Code and Zed in their own shapes', async () => {
  for (const directory of [
    '.gemini/antigravity',
    '.kiro',
    '.copilot',
    '.cline',
    '.config/opencode',
    '.qwen',
    '.config/zed',
  ])
    await mkdir(join(profile, directory), { recursive: true });
  await present(
    'antigravity',
    'kiro',
    'copilot',
    'cline',
    'opencode',
    'qwen',
    'zed',
  );
  const clients: McpSetupClient[] = [
    'antigravity',
    'kiro',
    'copilot',
    'cline',
    'opencode',
    'qwen',
    'zed',
  ];
  expect(await add('crystal', clients)).toEqual(
    clients.map((client) => ({ client, status: 'configured' })),
  );
  const url = `${ORIGIN}/mcp`;
  expect(
    await readJson(join(profile, '.gemini/config/mcp_config.json')),
  ).toEqual({
    mcpServers: { crystal: { serverUrl: url } },
  });
  expect(await readJson(join(profile, '.kiro/settings/mcp.json'))).toEqual({
    mcpServers: { crystal: { url } },
  });
  expect(await readJson(join(profile, '.copilot/mcp-config.json'))).toEqual({
    mcpServers: { crystal: { type: 'http', url, tools: ['*'] } },
  });
  expect(
    await readJson(
      join(profile, '.cline/data/settings/cline_mcp_settings.json'),
    ),
  ).toEqual({
    mcpServers: { crystal: { type: 'streamableHttp', url } },
  });
  expect(
    await readJson(join(profile, '.config/opencode/opencode.jsonc')),
  ).toEqual({
    mcp: { crystal: { type: 'remote', url } },
  });
  expect(await readJson(join(profile, '.qwen/settings.json'))).toEqual({
    mcpServers: { crystal: { httpUrl: url } },
  });
  expect(await readJson(join(profile, '.config/zed/settings.json'))).toEqual({
    context_servers: { crystal: { url } },
  });
  const inspection = await inspectLocalClients(
    entryFor('crystal'),
    connectionFor('crystal'),
    places(),
  );
  expect(
    inspection
      .filter(({ client }) => clients.includes(client))
      .map(({ status }) => status),
  ).toEqual(clients.map(() => 'configured'));
});

test('edits a configuration with comments in place, keeping its comments and settings', async () => {
  vi.stubEnv('XDG_CONFIG_HOME', join(profile, '.config'));
  await mkdir(join(profile, '.config/zed'), { recursive: true });
  await present('zed');
  const settings = [
    '// Zed settings',
    '{',
    '  "theme": "One Dark", // the editor theme',
    '  "context_servers": {',
    '    "other": { "url": "https://example.com/mcp" },',
    '  },',
    '}',
    '',
  ].join('\n');
  await writeFile(join(profile, '.config/zed/settings.json'), settings);
  expect(await add('crystal', ['zed'])).toEqual([
    { client: 'zed', status: 'configured' },
  ]);
  const written = await readFile(
    join(profile, '.config/zed/settings.json'),
    'utf8',
  );
  expect(written).toContain('// Zed settings');
  expect(written).toContain('"theme": "One Dark", // the editor theme');
  expect(parseJsonc(written)).toEqual({
    theme: 'One Dark',
    context_servers: {
      other: { url: 'https://example.com/mcp' },
      crystal: { url: `${ORIGIN}/mcp` },
    },
  });
});

test('on Linux an app’s servers are kept under the XDG configuration folder', async () => {
  runOn('linux');
  const clineExtension = join(
    profile,
    '.config/Code/User/globalStorage/saoudrizwan.claude-dev',
  );
  await mkdir(clineExtension, { recursive: true });
  await present('cline');
  await add('crystal', ['cline']);
  expect(
    await readJson(join(clineExtension, 'settings/cline_mcp_settings.json')),
  ).toEqual({
    mcpServers: {
      crystal: { type: 'streamableHttp', url: `${ORIGIN}/mcp` },
    },
  });
});

test('follows where each client keeps its servers: opencode’s nested list, an older Cline, Antigravity’s shared file', async () => {
  vi.stubEnv('XDG_CONFIG_HOME', join(profile, '.config'));
  await mkdir(join(profile, '.config/opencode'), { recursive: true });
  await writeFile(
    join(profile, '.config/opencode/opencode.jsonc'),
    '{ "mcp": { "servers": { "other": { "type": "local" } } } }',
  );
  const clineExtension = join(
    support(),
    'Code/User/globalStorage/saoudrizwan.claude-dev',
  );
  await mkdir(clineExtension, { recursive: true });
  await mkdir(join(profile, '.gemini/antigravity'), { recursive: true });
  await writeFile(join(profile, '.gemini/antigravity/mcp_config.json'), '{}');
  await present('opencode', 'cline', 'antigravity');
  await add('crystal', ['opencode', 'cline', 'antigravity']);
  const url = `${ORIGIN}/mcp`;
  expect(
    await readJson(join(profile, '.config/opencode/opencode.jsonc')),
  ).toEqual({
    mcp: {
      servers: { other: { type: 'local' }, crystal: { type: 'remote', url } },
    },
  });
  expect(
    await readJson(join(clineExtension, 'settings/cline_mcp_settings.json')),
  ).toEqual({
    mcpServers: { crystal: { type: 'streamableHttp', url } },
  });
  // Antigravity 2 reads only the file its IDE and CLI share; the older own file is left alone.
  expect(
    await readJson(join(profile, '.gemini/config/mcp_config.json')),
  ).toEqual({
    mcpServers: { crystal: { serverUrl: url } },
  });
  expect(
    await readJson(join(profile, '.gemini/antigravity/mcp_config.json')),
  ).toEqual({});
});

// The element is what `vibe mcp add <name> --url` (3.2.0) writes, without the OAuth table it adds:
// the relay takes no credentials.
test('adds itself to Mistral Vibe’s list of servers, replacing only its own element', async () => {
  await mkdir(join(profile, '.vibe'));
  await present('vibe');
  const configPath = join(profile, '.vibe/config.toml');
  await writeFile(
    configPath,
    [
      '# Vibe',
      'active_model = "devstral"',
      '',
      '[[mcp_servers]]',
      'name = "other"',
      'url = "https://example.com/mcp"',
      'transport = "streamable-http"',
      '',
      '[[mcp_servers]]',
      'name = "crystal"',
      'url = "http://127.0.0.1:23600/mcp"',
      'transport = "streamable-http"',
      '',
      '[mcp_servers.auth]',
      'type = "oauth"',
      'scopes = []',
      '',
      '[tools.bash]',
      'permission = "ask"',
      '',
    ].join('\n'),
  );
  const entry = entryFor('crystal');
  expect(
    (await inspectLocalClients(entry, connectionFor('crystal'), places())).find(
      ({ client }) => client === 'vibe',
    )?.status,
  ).toBe('outdated');
  expect(await add('crystal', ['vibe'])).toEqual([
    { client: 'vibe', status: 'configured' },
  ]);
  const written = await readFile(configPath, 'utf8');
  expect(written).toContain('# Vibe');
  expect(parse(written)).toEqual({
    active_model: 'devstral',
    mcp_servers: [
      {
        name: 'other',
        url: 'https://example.com/mcp',
        transport: 'streamable-http',
      },
      // Its address follows this installation; what else the element holds stays.
      {
        name: 'crystal',
        url: `${ORIGIN}/mcp`,
        transport: 'streamable-http',
        auth: { type: 'oauth', scopes: [] },
      },
    ],
    tools: { bash: { permission: 'ask' } },
  });
  expect(
    (await inspectLocalClients(entry, connectionFor('crystal'), places())).find(
      ({ client }) => client === 'vibe',
    )?.status,
  ).toBe('configured');
});

// The table is the `[mcp_servers.<name>]` + `url` form of xAI's Grok Build documentation.
test('adds itself to Grok Build as its own server table, keeping the rest of the file', async () => {
  await mkdir(join(profile, '.grok'));
  await present('grok');
  const configPath = join(profile, '.grok/config.toml');
  await writeFile(
    configPath,
    [
      '# Grok',
      'model = "grok-code"',
      '',
      '[mcp_servers.linear]',
      'url = "https://mcp.linear.app/mcp"',
      '',
    ].join('\n'),
  );
  expect(await add('crystal', ['grok'])).toEqual([
    { client: 'grok', status: 'configured' },
  ]);
  const written = await readFile(configPath, 'utf8');
  expect(written).toContain('# Grok');
  expect(parse(written)).toEqual({
    model: 'grok-code',
    mcp_servers: {
      linear: { url: 'https://mcp.linear.app/mcp' },
      crystal: { url: `${ORIGIN}/mcp`, enabled: true },
    },
  });
});

// Muse Code's documented settings: `mcp_servers` with `transport = "streamable_http"`, and a file
// that must state `"schema_version": 1` or Muse refuses to start.
test('adds itself to Muse Code, stating the settings schema and keeping the key a file uses', async () => {
  await mkdir(join(profile, '.config/muse'), { recursive: true });
  await present('muse');
  const settings = join(profile, '.config/muse/settings.json');
  const url = `${ORIGIN}/mcp`;
  expect(await add('crystal', ['muse'])).toEqual([
    { client: 'muse', status: 'configured' },
  ]);
  expect(await readJson(settings)).toEqual({
    schema_version: 1,
    mcp_servers: { crystal: { transport: 'streamable_http', url } },
  });
  await writeFile(
    settings,
    JSON.stringify({
      schema_version: 1,
      model: 'spark',
      mcpServers: { other: { url: 'https://example.com/mcp' } },
    }),
  );
  await add('crystal', ['muse']);
  expect(await readJson(settings)).toEqual({
    schema_version: 1,
    model: 'spark',
    mcpServers: {
      other: { url: 'https://example.com/mcp' },
      crystal: { transport: 'streamable_http', url },
    },
  });
});

/**
 * Each client of the wider catalogue, at the user-level file and in the entry shape its own
 * documentation and CLI use.
 */
const CATALOGUE: readonly {
  client: McpSetupClient;
  directory: string;
  file: string;
  format: 'json' | 'toml' | 'yaml';
  at: readonly string[];
  entry: (url: string) => unknown;
}[] = [
  {
    client: 'amp',
    directory: '.config/amp',
    file: 'settings.json',
    format: 'json',
    at: ['amp.mcpServers', 'crystal'],
    entry: (url) => ({ url }),
  },
  {
    client: 'bob',
    directory: '.bob',
    file: 'settings/mcp.json',
    format: 'json',
    at: ['mcpServers', 'crystal'],
    entry: (url) => ({ type: 'streamable-http', url }),
  },
  {
    client: 'codebuddy',
    directory: '.codebuddy',
    file: '.mcp.json',
    format: 'json',
    at: ['mcpServers', 'crystal'],
    entry: (url) => ({ url }),
  },
  {
    client: 'codewhale',
    directory: '.codewhale',
    file: 'mcp.json',
    format: 'json',
    at: ['servers', 'crystal'],
    entry: (url) => ({ url }),
  },
  {
    client: 'commandcode',
    directory: '.commandcode',
    file: 'mcp.json',
    format: 'json',
    at: ['mcpServers', 'crystal'],
    entry: (url) => ({ transport: 'http', url }),
  },
  {
    client: 'continue',
    directory: '.continue',
    file: 'mcpServers/mcp.json',
    format: 'json',
    at: ['mcpServers', 'crystal'],
    entry: (url) => ({ type: 'http', url }),
  },
  {
    client: 'cortex',
    directory: '.snowflake/cortex',
    file: 'mcp.json',
    format: 'json',
    at: ['mcpServers', 'crystal'],
    entry: (url) => ({ type: 'http', url }),
  },
  {
    client: 'crush',
    directory: '.config/crush',
    file: 'crush.json',
    format: 'json',
    at: ['mcp', 'crystal'],
    entry: (url) => ({ type: 'http', url }),
  },
  {
    client: 'deepagents',
    directory: '.deepagents',
    file: '.mcp.json',
    format: 'json',
    at: ['mcpServers', 'crystal'],
    entry: (url) => ({ url }),
  },
  {
    client: 'deepcode',
    directory: '.deepcode',
    file: 'deepcode_config.json',
    format: 'json',
    at: ['mcpServers', 'crystal'],
    entry: (url) => ({ type: 'streamableHttp', url }),
  },
  {
    client: 'devin',
    directory: '.config/devin',
    file: 'mcp_config.json',
    format: 'json',
    at: ['mcpServers', 'crystal'],
    entry: (url) => ({ url }),
  },
  {
    client: 'factory',
    directory: '.factory',
    file: 'mcp.json',
    format: 'json',
    at: ['mcpServers', 'crystal'],
    entry: (url) => ({ type: 'http', url }),
  },
  {
    client: 'firebender',
    directory: '.firebender',
    file: 'firebender.json',
    format: 'json',
    at: ['mcpServers', 'crystal'],
    entry: (url) => ({ url }),
  },
  {
    client: 'gajae',
    directory: '.gjc',
    file: 'agent/mcp.json',
    format: 'json',
    at: ['mcpServers', 'crystal'],
    entry: (url) => ({ type: 'http', url }),
  },
  {
    client: 'gitlab-duo',
    directory: '.gitlab/duo',
    file: 'mcp.json',
    format: 'json',
    at: ['mcpServers', 'crystal'],
    entry: (url) => ({ type: 'http', url }),
  },
  {
    client: 'jcode',
    directory: '.jcode',
    file: 'mcp.json',
    format: 'json',
    at: ['mcpServers', 'crystal'],
    entry: (url) => ({ url }),
  },
  {
    client: 'kilo',
    directory: '.config/kilo',
    file: 'kilo.jsonc',
    format: 'json',
    at: ['mcp', 'crystal'],
    entry: (url) => ({ type: 'remote', url, enabled: true }),
  },
  {
    client: 'kimi',
    directory: '.kimi-code',
    file: 'mcp.json',
    format: 'json',
    at: ['mcpServers', 'crystal'],
    entry: (url) => ({ transport: 'http', url }),
  },
  {
    client: 'mimo',
    directory: '.config/mimocode',
    file: 'mimocode.jsonc',
    format: 'json',
    at: ['mcp', 'crystal'],
    entry: (url) => ({ type: 'remote', url, enabled: true }),
  },
  {
    client: 'omp',
    directory: '.omp',
    file: 'agent/mcp.json',
    format: 'json',
    at: ['mcpServers', 'crystal'],
    entry: (url) => ({ type: 'http', url }),
  },
  {
    client: 'openhands',
    directory: '.openhands',
    file: 'mcp.json',
    format: 'json',
    at: ['mcpServers', 'crystal'],
    entry: (url) => ({ url, transport: 'http' }),
  },
  {
    client: 'pi',
    directory: '.pi',
    file: 'agent/mcp.json',
    format: 'json',
    at: ['mcpServers', 'crystal'],
    entry: (url) => ({ type: 'http', url }),
  },
  {
    client: 'rovodev',
    directory: '.rovodev',
    file: 'mcp.json',
    format: 'json',
    at: ['mcpServers', 'crystal'],
    entry: (url) => ({ url, transport: 'http' }),
  },
  {
    client: 'tabnine',
    directory: '.tabnine',
    file: 'agent/settings.json',
    format: 'json',
    at: ['mcpServers', 'crystal'],
    entry: (url) => ({ type: 'http', url }),
  },
  {
    client: 'xum',
    directory: '.xum',
    file: 'mcp.jsonc',
    format: 'json',
    at: ['servers', 'crystal'],
    entry: (url) => ({ transport: 'http', url }),
  },
  {
    client: 'zcode',
    directory: '.zcode',
    file: 'cli/config.json',
    format: 'json',
    at: ['mcp', 'servers', 'crystal'],
    entry: (url) => ({ type: 'http', url }),
  },
  {
    client: 'zero',
    directory: '.config/zero',
    file: 'config.json',
    format: 'json',
    at: ['mcp', 'servers', 'crystal'],
    entry: (url) => ({ type: 'http', url }),
  },
  {
    client: 'maki',
    directory: '.config/maki',
    file: 'mcp.toml',
    format: 'toml',
    at: ['mcp', 'crystal'],
    entry: (url) => ({ url }),
  },
  {
    client: 'reasonix',
    directory: '.reasonix',
    file: 'config.toml',
    format: 'toml',
    at: ['plugins', '0'],
    entry: (url) => ({ name: 'crystal', type: 'http', url }),
  },
  {
    client: 'goose',
    directory: '.config/goose',
    file: 'config.yaml',
    format: 'yaml',
    at: ['extensions', 'crystal'],
    entry: (url) => ({
      name: 'crystal',
      type: 'streamable_http',
      uri: url,
      enabled: true,
    }),
  },
  {
    client: 'hermes',
    directory: '.hermes',
    file: 'config.yaml',
    format: 'yaml',
    at: ['mcp_servers', 'crystal'],
    entry: (url) => ({ url }),
  },
];

test('adds the address to every client of the wider catalogue in its own shape', async () => {
  vi.stubEnv('DEEPAGENTS_HOME', '');
  vi.stubEnv('HERMES_HOME', '');
  vi.stubEnv('KIMI_CODE_HOME', '');
  for (const { directory } of CATALOGUE)
    await mkdir(join(profile, directory), { recursive: true });
  await present(...CATALOGUE.map(({ client }) => client));
  const clients = CATALOGUE.map(({ client }) => client);
  expect(await add('crystal', clients)).toEqual(
    clients.map((client) => ({ client, status: 'configured' })),
  );
  const url = `${ORIGIN}/mcp`;
  for (const { client, directory, file, format, at, entry } of CATALOGUE) {
    const text = await readFile(join(profile, directory, file), 'utf8');
    const parsed: unknown =
      format === 'toml'
        ? parse(text)
        : format === 'yaml'
          ? parseYaml(text)
          : parseJsonc(text);
    const value = at.reduce<unknown>(
      (node, key) => (node as Record<string, unknown> | undefined)?.[key],
      parsed,
    );
    expect(value, client).toEqual(entry(url));
  }
  const inspection = await inspectLocalClients(
    entryFor('crystal'),
    connectionFor('crystal'),
    places(),
  );
  expect(
    inspection
      .filter(({ client }) => clients.includes(client))
      .map(({ status }) => status),
  ).toEqual(clients.map(() => 'configured'));
});

test('keeps YAML comments and other extensions when adding itself to Goose', async () => {
  await mkdir(join(profile, '.config/goose'), { recursive: true });
  await present('goose');
  const configPath = join(profile, '.config/goose/config.yaml');
  await writeFile(
    configPath,
    [
      '# Goose',
      'GOOSE_PROVIDER: anthropic',
      'extensions:',
      '  developer:',
      '    type: builtin',
      '    enabled: true',
      '',
    ].join('\n'),
  );
  expect(await add('crystal', ['goose'])).toEqual([
    { client: 'goose', status: 'configured' },
  ]);
  const written = await readFile(configPath, 'utf8');
  expect(written).toContain('# Goose');
  expect(parseYaml(written)).toEqual({
    GOOSE_PROVIDER: 'anthropic',
    extensions: {
      developer: { type: 'builtin', enabled: true },
      crystal: {
        name: 'crystal',
        type: 'streamable_http',
        uri: `${ORIGIN}/mcp`,
        enabled: true,
      },
    },
  });
});

// Tools that install skills or MCP servers for many agents create their configuration folders,
// so a folder alone is no proof the app is on this Mac.
test('finds an app by its bundle or its CLI, never by a configuration folder alone', async () => {
  await mkdir(join(profile, '.kiro/settings'), { recursive: true });
  await writeFile(join(profile, '.kiro/settings/mcp.json'), '{}');
  await mkdir(join(profile, '.grok'));
  const installed = async () =>
    Object.fromEntries(
      (
        await inspectLocalClients(
          entryFor('crystal'),
          connectionFor('crystal'),
          places(),
        )
      )
        .filter(({ client }) => ['kiro', 'grok', 'pi'].includes(client))
        .map(({ client, installed }) => [client, installed]),
    );
  expect(await installed()).toEqual({ kiro: false, grok: false, pi: false });
  expect(await add('crystal', ['kiro'])).toEqual([
    { client: 'kiro', status: 'not-installed' },
  ]);
  // The app's bundle, or its CLI where CLIs install.
  await mkdir(join(profile, 'Applications/Kiro.app'), { recursive: true });
  await present('grok');
  // A command name other programs share counts only beside the app's own settings.
  await present('pi');
  expect(await installed()).toEqual({ kiro: true, grok: true, pi: false });
  await mkdir(join(profile, '.pi'));
  expect(await installed()).toEqual({ kiro: true, grok: true, pi: true });
});

test('a moved address is followed, and what the user set on Crystal’s entry stays', async () => {
  await add('crystal', ['codex', 'claude-code'], 'http://127.0.0.1:23600');
  const codexPath = join(profile, '.codex/config.toml');
  // The user turns Crystal off in Codex and gives Claude Code a header.
  await writeFile(
    codexPath,
    (await readFile(codexPath, 'utf8')) +
      'enabled = false\ntool_timeout_sec = 90\n',
  );
  const claude = await readJson(join(profile, '.claude.json'));
  claude.mcpServers.crystal.headers = { 'X-Team': 'design' };
  await writeFile(join(profile, '.claude.json'), JSON.stringify(claude));
  // The relay moved: a start follows it and keeps everything else.
  await add('crystal', 'existing');
  expect((await codexServers()).crystal).toEqual({
    url: `${ORIGIN}/mcp`,
    enabled: false,
    tool_timeout_sec: 90,
  });
  expect((await claudeServers()).crystal).toEqual({
    type: 'http',
    url: `${ORIGIN}/mcp`,
    headers: { 'X-Team': 'design' },
  });
  // A start that has nothing to follow writes nothing, and an entry the user removed stays gone.
  delete claude.mcpServers.crystal;
  await writeFile(join(profile, '.claude.json'), JSON.stringify(claude));
  await add('crystal', 'existing');
  expect((await claudeServers()).crystal).toBeUndefined();
});

test('drops Crystal registrations whose installation is gone and keeps everything else', async () => {
  // Stdio bridges of earlier Crystal builds: a live dev app, a deleted dev app (its
  // `mcp.mjs` is gone) and a dev slot whose data directory was removed.
  const bridge = async (name: string, deleted?: 'app' | 'data') => {
    const entrypoint = join(profile, name, 'mcp.mjs');
    const connection = join(profile, name, 'data/connection.json');
    await mkdir(join(profile, name, 'data'), { recursive: true });
    await writeFile(entrypoint, '');
    await writeFile(connection, '{}');
    if (deleted === 'app') await rm(entrypoint);
    if (deleted === 'data')
      await rm(join(profile, name, 'data'), { recursive: true });
    return {
      command: process.execPath,
      args: [entrypoint, '--stdio', '--connection', connection],
    };
  };
  const servers = {
    crystal: { url: 'http://127.0.0.1:23600/mcp' },
    'crystal-dev-3111': await bridge('live'),
    'crystal-dev-3211': await bridge('deleted-app', 'app'),
    'crystal-dev-3311': await bridge('deleted-data', 'data'),
    // Written by the user under a Crystal-like name, and one unrelated to Crystal.
    'crystal-mine': { command: '/nowhere/node', args: ['/nowhere/server.js'] },
    other: { url: 'https://example.com/mcp' },
  };
  await writeFile(
    join(profile, '.claude.json'),
    JSON.stringify({ mcpServers: servers }),
  );
  await writeFile(
    join(profile, '.codex/config.toml'),
    Object.entries(servers)
      .map(([name, entry]) =>
        'url' in entry
          ? `[mcp_servers.${name}]\nurl = "${entry.url}"\n`
          : `[mcp_servers.${name}]\ncommand = ${JSON.stringify(entry.command)}\nargs = ${JSON.stringify(entry.args)}\n`,
      )
      .join('\n'),
  );
  await add('crystal', 'existing');
  for (const current of [await claudeServers(), await codexServers()]) {
    expect(Object.keys(current).sort()).toEqual([
      'crystal',
      'crystal-dev-3111',
      'crystal-mine',
      'other',
    ]);
    expect(current['crystal-dev-3111']).toMatchObject(
      servers['crystal-dev-3111'],
    );
    expect(current.crystal).toMatchObject({ url: `${ORIGIN}/mcp` });
  }
});

test('a configuration kept as a symlink stays one, and keeps its permissions', async () => {
  const dotfiles = join(profile, 'dotfiles');
  await mkdir(dotfiles);
  await writeFile(join(dotfiles, 'mcp.json'), '{ "mcpServers": {} }\n');
  await chmod(join(dotfiles, 'mcp.json'), 0o644);
  await symlink(join(dotfiles, 'mcp.json'), join(profile, '.cursor/mcp.json'));
  expect(await add('crystal', ['cursor'])).toEqual([
    { client: 'cursor', status: 'configured' },
  ]);
  expect(
    (await lstat(join(profile, '.cursor/mcp.json'))).isSymbolicLink(),
  ).toBe(true);
  expect(
    (await readJson(join(dotfiles, 'mcp.json'))).mcpServers.crystal,
  ).toEqual({
    url: `${ORIGIN}/mcp`,
  });
  expect((await lstat(join(dotfiles, 'mcp.json'))).mode & 0o777).toBe(0o644);
});

test('a CLI kept by a version manager without shims is still found', async () => {
  const folders = [
    // A tool mise installed itself, and the npm globals of a Node mise or asdf manages.
    '.local/share/mise/installs/npm-anthropic-ai-claude-code/2.1.0/bin',
    '.local/share/mise/installs/node/24.1.0/bin',
    '.asdf/installs/nodejs/22.4.0/bin',
  ].map((folder) => join(profile, folder));
  for (const folder of folders) await mkdir(folder, { recursive: true });
  expect(commandDirectories()).toEqual(expect.arrayContaining(folders));
});

const additionalClients = [
  ['auggie', '.augment/settings.json', 'mcpServers.crystal', { type: 'http' }],
  [
    'autohand',
    '.autohand/config.json',
    'mcp.servers.0',
    { name: 'crystal', transport: 'http' },
  ],
  [
    'crow-cli',
    '.agents/crow/config.yaml',
    'mcpServers.crystal',
    { transport: 'http' },
  ],
  ['dimcode', '.dimcode/v2/mcp.json', 'mcpServers.crystal', { type: 'http' }],
  ['junie', '.junie/mcp/mcp.json', 'mcpServers.crystal', {}],
  ['kimchi', '.config/kimchi/harness/mcp.json', 'mcpServers.crystal', {}],
  ['minimax-code', '.minimax/mcp.json', 'mcpServers.crystal', { type: 'http' }],
  [
    'nova',
    '.nova/config.json',
    'mcpServers.crystal',
    { type: 'http', scope: 'user' },
  ],
  [
    'poolside',
    '.config/poolside/settings.yaml',
    'mcp_servers.crystal.transport',
    { type: 'http' },
  ],
  ['qoder', '.qoder/settings.json', 'mcpServers.crystal', { type: 'http' }],
  ['sigit', '.config/sigit/mcp.toml', 'server.0', { name: 'crystal' }],
  ['stakpak', '.stakpak/mcp.toml', 'mcpServers.crystal', {}],
] as const;

test.each(additionalClients)(
  'adds, finds, repairs and disconnects %s',
  async (client, file, key, fields) => {
    const path = join(profile, file);
    await mkdir(dirname(path), { recursive: true });
    await present(client);
    if (client === 'crow-cli') await writeFile(path, 'defaults: true\n');
    const readEntry = async () => {
      const text = await readFile(path, 'utf8');
      const config: unknown = file.endsWith('.yaml')
        ? parseYaml(text)
        : file.endsWith('.toml')
          ? parse(text)
          : JSON.parse(text);
      return key
        .split('.')
        .reduce<unknown>(
          (obj, field) => (obj as Record<string, unknown> | undefined)?.[field],
          config,
        );
    };
    expect(await add('crystal', [client])).toEqual([
      { client, status: 'configured' },
    ]);
    expect(await readEntry()).toEqual({ ...fields, url: ORIGIN + '/mcp' });
    expect(
      (
        await inspectLocalClients(
          entryFor('crystal'),
          connectionFor('crystal'),
          places(),
        )
      ).find((item) => item.client === client)?.status,
    ).toBe('configured');
    expect(await add('crystal', 'existing')).toEqual([]);
    const moved = 'http://127.0.0.1:23654';
    expect(await add('crystal', 'existing', moved)).toEqual([
      { client, status: 'configured' },
    ]);
    expect(await readEntry()).toEqual({ ...fields, url: moved + '/mcp' });
    await disconnectLocalClient(
      entryFor('crystal'),
      connectionFor('crystal'),
      client,
    );
    expect(await readEntry()).toBeUndefined();
    expect(await add('crystal', 'existing')).toEqual([]);
  },
);

test('keeps transport headers and protects other endpoints in a nested YAML transport', async () => {
  const directory = join(profile, '.config/poolside');
  const path = join(directory, 'settings.yaml');
  await mkdir(directory, { recursive: true });
  await present('poolside');
  const config = (url: string) => ({
    mcp_servers: {
      crystal: {
        transport: { type: 'http', url, headers: ['X-User: keep'] },
        enabled_tools: ['look'],
      },
    },
  });
  await writeFile(path, JSON.stringify(config('https://example.org/mcp')));
  expect(await add('crystal', ['poolside'])).toEqual([
    { client: 'poolside', status: 'conflict' },
  ]);
  await expect(
    disconnectLocalClient(
      entryFor('crystal'),
      connectionFor('crystal'),
      'poolside',
    ),
  ).rejects.toThrow('CONFLICT');
  await writeFile(path, JSON.stringify(config('http://127.0.0.1:23600/mcp')));
  await add('crystal', 'existing');
  expect(parseYaml(await readFile(path, 'utf8'))).toEqual(
    config(ORIGIN + '/mcp'),
  );
  expect(await add('crystal', 'existing')).toEqual([]);
});

test.each([
  [
    'json',
    '{"mcp":{"enabled":false,"servers":[{"name":"other","command":"keep"}]}}',
  ],
  [
    'yaml',
    'mcp:\n  enabled: false\n  servers:\n    - name: other\n      command: keep\n',
  ],
  [
    'toml',
    '[mcp]\nenabled = false\n[[mcp.servers]]\nname = "other"\ncommand = "keep"\n',
  ],
  ['toml', '[mcp]\nenabled = false\nservers = []\n'],
] as const)(
  'updates the chosen %s list by name and preserves disabled MCP and unrelated entries',
  async (extension, source) => {
    const directory = join(profile, '.autohand');
    await mkdir(directory, { recursive: true });
    const path = join(directory, 'config.' + extension);
    await writeFile(path, source);
    await present('autohand');
    const read = async () => {
      const text = await readFile(path, 'utf8');
      return extension === 'toml' ? parse(text) : parseYaml(text);
    };
    const original = await read();
    expect(await add('crystal', ['autohand'])).toEqual([
      { client: 'autohand', status: 'configured' },
    ]);
    expect(await add('crystal', 'existing')).toEqual([]);
    await disconnectLocalClient(
      entryFor('crystal'),
      connectionFor('crystal'),
      'autohand',
    );
    expect(await read()).toEqual(original);
    expect(await readdir(directory)).toEqual(['config.' + extension]);
  },
);

test('refuses ambiguous Autohand files and lets Crow create its own initial configuration', async () => {
  await present('autohand', 'crow-cli');
  const dir = join(profile, '.autohand');
  await mkdir(dir);
  await writeFile(join(dir, 'config.toml'), '');
  await writeFile(join(dir, 'config.json'), '{}');
  expect(await add('crystal', ['autohand', 'crow-cli'])).toEqual([
    { client: 'autohand', status: 'failed' },
    { client: 'crow-cli', status: 'not-installed' },
  ]);
  await expect(
    readFile(join(profile, '.agents/crow/config.yaml')),
  ).rejects.toMatchObject({ code: 'ENOENT' });
});

test('respects legacy settings and a second user-level server file', async () => {
  await present('nova', 'stakpak');
  await mkdir(join(profile, '.compass'));
  await mkdir(join(profile, '.stakpak'));
  const other = join(profile, '.compass/.mcp.json');
  await writeFile(
    other,
    JSON.stringify({
      mcpServers: { crystal: { url: 'https://example.org/mcp' } },
    }),
  );
  const path = join(profile, '.stakpak/mcp.json');
  await writeFile(path, '{}');
  expect(await add('crystal', ['nova', 'stakpak'])).toEqual([
    { client: 'nova', status: 'conflict' },
    { client: 'stakpak', status: 'configured' },
  ]);
  expect(await readJson(path)).toEqual({
    mcpServers: { crystal: { url: ORIGIN + '/mcp' } },
  });
  await rm(other);
  await add('crystal', ['nova']);
  expect(await readJson(join(profile, '.compass/config.json'))).toMatchObject({
    mcpServers: { crystal: { scope: 'user' } },
  });
});

test('creates a missing named list inside a custom YAML profile', async () => {
  const path = join(profile, 'profile.yml');
  vi.stubEnv('AUTOHAND_CONFIG', path);
  await writeFile(path, '# user profile\nmcp:\n  enabled: true\n');
  await present('autohand');
  expect(await add('crystal', ['autohand'])).toEqual([
    { client: 'autohand', status: 'configured' },
  ]);
  const content = await readFile(path, 'utf8');
  expect(content).toContain('# user profile');
  expect(parseYaml(content)).toEqual({
    mcp: {
      enabled: true,
      servers: [{ name: 'crystal', transport: 'http', url: ORIGIN + '/mcp' }],
    },
  });
});

test('manual examples use the actual client format without exposing any existing settings', async () => {
  await mkdir(join(profile, '.config/goose'), { recursive: true });
  await present('claude-desktop', 'windsurf', 'zed', 'goose');
  await writeFile(
    join(profile, '.claude.json'),
    JSON.stringify({ mcpServers: { private: { token: 'keep-private' } } }),
  );
  const entry = entryFor('crystal');
  const clients = await inspectLocalClients(
    entry,
    connectionFor('crystal'),
    places(),
  );
  const snippet = (id: McpSetupClient) =>
    clients.find(({ client }) => client === id)!.manual!.text;
  expect(JSON.stringify(clients)).not.toContain('keep-private');
  expect(JSON.parse(snippet('claude-desktop'))).toEqual({
    mcpServers: { crystal: { command: entry.command, args: entry.args } },
  });
  expect(JSON.parse(snippet('windsurf'))).toEqual({
    mcpServers: { crystal: { serverUrl: entry.url } },
  });
  expect(JSON.parse(snippet('zed'))).toHaveProperty(
    'context_servers.crystal.url',
    entry.url,
  );
  expect(parseYaml(snippet('goose'))).toHaveProperty(
    'extensions.crystal.uri',
    entry.url,
  );
  expect(parse(snippet('codex'))).toHaveProperty(
    'mcp_servers.crystal.url',
    entry.url,
  );
});
