import { existsSync, readdirSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { isJsonObject } from '@repo/api-contracts/mcp-host/relay';
import type {
  McpServerEntry,
  McpSetupClient,
} from '@repo/api-contracts/mcp-host/client-setup';

/**
 * Where one agent app keeps its user-level MCP servers on a Mac, and the entry it reads for a
 * server reached by address. Each fact is checked against the app's own CLI, its documentation,
 * or a maintained catalogue of agent configurations; none is guessed.
 */
export interface ClientDefinition {
  readonly client: McpSetupClient;
  /** Present once the client has been installed and run on this Mac. */
  readonly marker: string;
  readonly path: string;
  /**
   * `json` files may hold comments and trailing commas (JSONC); both are kept on edit. `toml`
   * keeps each server as its own table under the key, `toml-list` as an array of tables whose
   * elements name themselves, `yaml` as a map under the key.
   */
  readonly format: 'json' | 'toml' | 'toml-list' | 'yaml';
  /** Where, in the parsed configuration, the servers sit by name (`toml`: one key). */
  readonly servers: (config: Record<string, unknown>) => readonly string[];
  /** The entry exactly as this client stores it. */
  readonly stored: (entry: McpServerEntry) => Record<string, unknown>;
  /** Apps that run on this client's configuration, found by the start of their bundle name. */
  readonly via: readonly { readonly name: string; readonly bundle: string }[];
  /** Top-level settings the client will not start without, written where missing (JSON). */
  readonly required?: Readonly<Record<string, unknown>>;
}

const CONDUCTOR = { name: 'Conductor', bundle: 'Conductor' };
const T3_CODE = { name: 'T3 Code', bundle: 'T3 Code' };

const at =
  (...path: string[]) =>
  (): readonly string[] =>
    path;

/** The first key the file already uses alone, else the client's own default. */
const keptKey =
  (preferred: string, alternative: string) =>
  (config: Record<string, unknown>): readonly string[] =>
    !Object.hasOwn(config, preferred) && Object.hasOwn(config, alternative)
      ? [alternative]
      : [preferred];

/** `preferred` unless only `existing` is there. */
const keptFile = (preferred: string, existing: string) =>
  existsSync(existing) && !existsSync(preferred) ? existing : preferred;

/** A JSON client whose settings live in its own directory under `mcpServers` (the common case). */
function own(
  client: McpSetupClient,
  directory: string,
  file: string,
  stored: ClientDefinition['stored'],
  options: Partial<
    Pick<ClientDefinition, 'servers' | 'format' | 'required'>
  > = {},
): ClientDefinition {
  return {
    client,
    marker: directory,
    path: join(directory, file),
    format: options.format ?? 'json',
    servers: options.servers ?? at('mcpServers'),
    stored,
    via: [],
    ...(options.required ? { required: options.required } : {}),
  };
}

/**
 * What shows an app is installed, rather than only configured: a configuration directory alone is
 * no proof, since tools that install skills or MCP servers for many agents create theirs too.
 * `apps` are bundle names in an Applications folder, `commands` executables in the places CLIs
 * install to, `owned` paths only the app itself creates (an editor extension's storage). A command
 * whose name other programs may share (`confirmed`) counts only beside the app's own settings.
 */
export interface InstallEvidence {
  readonly apps?: readonly string[];
  readonly commands?: readonly string[];
  readonly owned?: readonly string[];
  readonly confirmed?: boolean;
}

export function installEvidence(): Readonly<
  Record<McpSetupClient, InstallEvidence>
> {
  const home = homedir();
  const extensions = join(
    home,
    'Library/Application Support/Code/User/globalStorage',
  );
  return {
    'claude-code': { commands: ['claude'] },
    codex: { apps: ['Codex'], commands: ['codex'] },
    cursor: { apps: ['Grok Build', 'Cursor'], commands: ['cursor'] },
    'claude-desktop': { apps: ['Claude'] },
    // `code` is also what Cursor and others install as their command, so only the app counts.
    vscode: { apps: ['Visual Studio Code', 'Visual Studio Code - Insiders'] },
    gemini: { commands: ['gemini'] },
    windsurf: { apps: ['Windsurf'], commands: ['windsurf'] },
    antigravity: { apps: ['Antigravity'], commands: ['agy', 'antigravity'] },
    kiro: { apps: ['Kiro'], commands: ['kiro-cli'] },
    copilot: { commands: ['copilot'] },
    cline: {
      commands: ['cline'],
      owned: [join(extensions, 'saoudrizwan.claude-dev')],
    },
    opencode: { commands: ['opencode'] },
    vibe: { commands: ['vibe'] },
    muse: { commands: ['muse'], confirmed: true },
    grok: { commands: ['grok'] },
    qwen: { commands: ['qwen'] },
    zed: { apps: ['Zed'], commands: ['zed'] },
    amp: { commands: ['amp'], confirmed: true },
    bob: { apps: ['IBM Bob', 'Bob'] },
    codebuddy: { apps: ['CodeBuddy'], commands: ['codebuddy'] },
    codewhale: { commands: ['codewhale'] },
    commandcode: { commands: ['commandcode', 'cmd'], confirmed: true },
    continue: {
      commands: ['cn'],
      owned: [join(extensions, 'continue.continue')],
      confirmed: true,
    },
    cortex: { commands: ['cortex'], confirmed: true },
    crush: { commands: ['crush'] },
    deepagents: { commands: ['deepagents', 'dcode'], confirmed: true },
    deepcode: { commands: ['deepcode'] },
    devin: { commands: ['devin'] },
    factory: { commands: ['droid'], confirmed: true },
    firebender: { commands: ['firebender'] },
    gajae: { commands: ['gjc'] },
    'gitlab-duo': { commands: ['duo'], confirmed: true },
    jcode: { commands: ['jcode'] },
    kilo: {
      commands: ['kilo'],
      owned: [join(extensions, 'kilocode.kilo-code')],
      confirmed: true,
    },
    kimi: { commands: ['kimi'] },
    mimo: { commands: ['mimo', 'mimocode'], confirmed: true },
    omp: { commands: ['omp'], confirmed: true },
    openhands: { commands: ['openhands'] },
    pi: { commands: ['pi'], confirmed: true },
    rovodev: { commands: ['acli'], confirmed: true },
    tabnine: { commands: ['tabnine'] },
    xum: { commands: ['xum'] },
    zcode: { commands: ['zcode'] },
    zero: { commands: ['zero'], confirmed: true },
    maki: { commands: ['maki'], confirmed: true },
    reasonix: { commands: ['reasonix'] },
    // `goose` is also a common database migration tool.
    goose: { apps: ['Goose'], commands: ['goose'], confirmed: true },
    hermes: { commands: ['hermes'], confirmed: true },
  };
}

/**
 * Where CLIs land on a Mac. A GUI app is not given the terminal's PATH, so the usual install
 * locations are looked in by name, beside whatever PATH this process has.
 */
export function commandDirectories(): readonly string[] {
  const home = homedir();
  const managed = (root: string, inner = 'bin') => {
    try {
      return readdirSync(root).map((version) => join(root, version, inner));
    } catch {
      return [];
    }
  };
  return [
    ...(process.env.PATH ?? '').split(':').filter(Boolean),
    '/opt/homebrew/bin',
    '/usr/local/bin',
    join(home, '.local/bin'),
    join(home, 'bin'),
    join(home, '.claude/local'),
    join(home, '.npm-global/bin'),
    join(home, '.bun/bin'),
    join(home, '.volta/bin'),
    join(home, '.cargo/bin'),
    join(home, '.deno/bin'),
    join(home, 'Library/pnpm'),
    join(home, '.asdf/shims'),
    join(home, '.local/share/mise/shims'),
    join(home, '.opencode/bin'),
    join(home, '.kimi-code/bin'),
    join(home, '.grok/bin'),
    ...managed(join(home, '.nvm/versions/node')),
    // Without shims, mise and asdf leave each tool's commands in its version's own folder,
    // the npm globals of a Node they manage included.
    ...managed(join(home, '.local/share/mise/installs'), '').flatMap((tool) =>
      managed(tool),
    ),
    ...managed(join(home, '.asdf/installs/nodejs')),
    ...managed(
      join(home, '.local/share/fnm/node-versions'),
      'installation/bin',
    ),
    ...managed(
      join(home, 'Library/Application Support/fnm/node-versions'),
      'installation/bin',
    ),
  ];
}

const address = ({ url }: McpServerEntry) => ({ url });
const typedHttp = ({ url }: McpServerEntry) => ({ type: 'http', url });

export function clientDefinitions(): readonly ClientDefinition[] {
  const home = homedir();
  const support = join(home, 'Library/Application Support');
  const env = process.env;
  const config = env.XDG_CONFIG_HOME || join(home, '.config');
  const codexDirectory = env.CODEX_HOME || join(home, '.codex');
  const claudePath = env.CLAUDE_CONFIG_DIR
    ? join(env.CLAUDE_CONFIG_DIR, '.claude.json')
    : join(home, '.claude.json');
  // Cline 4 keeps one file for its extension and CLI; older extensions kept theirs in VS Code.
  const clineHome = join(home, '.cline');
  const clineExtension = join(
    support,
    'Code/User/globalStorage/saoudrizwan.claude-dev',
  );
  const clineShared = existsSync(clineHome) || !existsSync(clineExtension);
  const opencode = join(config, 'opencode');
  const kilo = join(config, 'kilo');
  const mimo = join(config, 'mimocode');
  const amp = join(config, 'amp');
  const grokHome = env.GROK_HOME || join(home, '.grok');
  return [
    {
      client: 'claude-code',
      marker: claudePath,
      path: claudePath,
      format: 'json',
      servers: at('mcpServers'),
      stored: typedHttp,
      via: [CONDUCTOR, T3_CODE],
    },
    {
      client: 'codex',
      marker: codexDirectory,
      path: join(codexDirectory, 'config.toml'),
      format: 'toml',
      servers: at('mcp_servers'),
      stored: address,
      via: [{ name: 'Codex app', bundle: 'Codex' }, CONDUCTOR, T3_CODE],
    },
    // Cursor's desktop app is Grok Build now; its settings stay where Cursor kept them.
    own('cursor', join(home, '.cursor'), 'mcp.json', address),
    own(
      'claude-desktop',
      join(support, 'Claude'),
      'claude_desktop_config.json',
      ({ command, args }) => ({
        command,
        args,
      }),
    ),
    own('vscode', join(support, 'Code/User'), 'mcp.json', typedHttp, {
      servers: at('servers'),
    }),
    own('gemini', join(home, '.gemini'), 'settings.json', ({ url }) => ({
      httpUrl: url,
    })),
    own(
      'windsurf',
      join(home, '.codeium/windsurf'),
      'mcp_config.json',
      ({ url }) => ({
        serverUrl: url,
      }),
    ),
    {
      // The IDE and CLI share one file; their older per-product files are no longer read.
      ...own(
        'antigravity',
        join(home, '.gemini/antigravity'),
        '',
        ({ url }) => ({
          serverUrl: url,
        }),
      ),
      path: join(home, '.gemini/config/mcp_config.json'),
    },
    own('kiro', join(home, '.kiro'), 'settings/mcp.json', address),
    own(
      'copilot',
      env.COPILOT_HOME || join(home, '.copilot'),
      'mcp-config.json',
      ({ url }) => ({ type: 'http', url, tools: ['*'] }),
    ),
    {
      ...own(
        'cline',
        clineShared ? clineHome : clineExtension,
        '',
        ({ url }) => ({
          type: 'streamableHttp',
          url,
        }),
      ),
      path: clineShared
        ? join(clineHome, 'data/settings/cline_mcp_settings.json')
        : join(clineExtension, 'settings/cline_mcp_settings.json'),
    },
    {
      // The file opencode writes itself is `opencode.jsonc`, flat under `mcp`; a file that already
      // nests its servers under `mcp.servers` (opencode 2) is kept so.
      ...own('opencode', opencode, '', ({ url }) => ({ type: 'remote', url }), {
        servers: (current) =>
          isJsonObject(current.mcp) && isJsonObject(current.mcp.servers)
            ? ['mcp', 'servers']
            : ['mcp'],
      }),
      path: keptFile(
        join(opencode, 'opencode.jsonc'),
        join(opencode, 'opencode.json'),
      ),
    },
    // What `vibe mcp add` writes, without the OAuth table it adds: the relay takes no credentials.
    own(
      'vibe',
      env.VIBE_HOME || join(home, '.vibe'),
      'config.toml',
      ({ url }) => ({
        url,
        transport: 'streamable-http',
      }),
      { format: 'toml-list', servers: at('mcp_servers') },
    ),
    // `mcp_servers` is Muse Code's documented key; since 0.2.1 it also reads `mcpServers`.
    own(
      'muse',
      join(config, 'muse'),
      'settings.json',
      ({ url }) => ({
        transport: 'streamable_http',
        url,
      }),
      {
        servers: keptKey('mcp_servers', 'mcpServers'),
        required: { schema_version: 1 },
      },
    ),
    // Grok Build also reads Claude Code's and Cursor's servers; its own file is `config.toml`.
    own(
      'grok',
      grokHome,
      'config.toml',
      ({ url }) => ({ url, enabled: true }),
      {
        format: 'toml',
        servers: at('mcp_servers'),
      },
    ),
    own(
      'qwen',
      env.QWEN_HOME || join(home, '.qwen'),
      'settings.json',
      ({ url }) => ({
        httpUrl: url,
      }),
    ),
    own('zed', join(config, 'zed'), 'settings.json', address, {
      servers: at('context_servers'),
    }),
    {
      ...own('amp', amp, '', address, { servers: at('amp.mcpServers') }),
      // An existing `settings.jsonc` is the one Amp reads.
      path: existsSync(join(amp, 'settings.jsonc'))
        ? join(amp, 'settings.jsonc')
        : join(amp, 'settings.json'),
    },
    own('bob', join(home, '.bob'), 'settings/mcp.json', ({ url }) => ({
      type: 'streamable-http',
      url,
    })),
    // Without a stated type, CodeBuddy infers it from `url`.
    own('codebuddy', join(home, '.codebuddy'), '.mcp.json', address),
    own('codewhale', join(home, '.codewhale'), 'mcp.json', address, {
      servers: keptKey('servers', 'mcpServers'),
    }),
    own('commandcode', join(home, '.commandcode'), 'mcp.json', ({ url }) => ({
      transport: 'http',
      url,
    })),
    own('continue', join(home, '.continue'), 'mcpServers/mcp.json', typedHttp),
    own('cortex', join(home, '.snowflake/cortex'), 'mcp.json', typedHttp),
    own('crush', join(config, 'crush'), 'crush.json', typedHttp, {
      servers: at('mcp'),
    }),
    own(
      'deepagents',
      env.DEEPAGENTS_HOME || join(home, '.deepagents'),
      '.mcp.json',
      address,
    ),
    own(
      'deepcode',
      join(home, '.deepcode'),
      'deepcode_config.json',
      ({ url }) => ({
        type: 'streamableHttp',
        url,
      }),
    ),
    own('devin', join(config, 'devin'), 'mcp_config.json', address),
    own('factory', join(home, '.factory'), 'mcp.json', typedHttp),
    own('firebender', join(home, '.firebender'), 'firebender.json', address),
    own('gajae', join(home, '.gjc'), 'agent/mcp.json', typedHttp),
    own('gitlab-duo', join(home, '.gitlab/duo'), 'mcp.json', typedHttp),
    own('jcode', join(home, '.jcode'), 'mcp.json', address, {
      servers: keptKey('mcpServers', 'servers'),
    }),
    {
      ...own(
        'kilo',
        kilo,
        '',
        ({ url }) => ({ type: 'remote', url, enabled: true }),
        {
          servers: at('mcp'),
        },
      ),
      path: keptFile(join(kilo, 'kilo.jsonc'), join(kilo, 'kilo.json')),
    },
    own(
      'kimi',
      env.KIMI_CODE_HOME || join(home, '.kimi-code'),
      'mcp.json',
      ({ url }) => ({
        transport: 'http',
        url,
      }),
    ),
    {
      ...own(
        'mimo',
        mimo,
        '',
        ({ url }) => ({ type: 'remote', url, enabled: true }),
        {
          servers: at('mcp'),
        },
      ),
      path: keptFile(join(mimo, 'mimocode.jsonc'), join(mimo, 'mimocode.json')),
    },
    own('omp', join(home, '.omp'), 'agent/mcp.json', typedHttp),
    own('openhands', join(home, '.openhands'), 'mcp.json', ({ url }) => ({
      url,
      transport: 'http',
    })),
    // Pi reads MCP servers through its pi-mcp-adapter package.
    own('pi', join(home, '.pi'), 'agent/mcp.json', typedHttp),
    own('rovodev', join(home, '.rovodev'), 'mcp.json', ({ url }) => ({
      url,
      transport: 'http',
    })),
    own('tabnine', join(home, '.tabnine'), 'agent/settings.json', typedHttp),
    own(
      'xum',
      join(home, '.xum'),
      'mcp.jsonc',
      ({ url }) => ({ transport: 'http', url }),
      {
        servers: at('servers'),
      },
    ),
    own('zcode', join(home, '.zcode'), 'cli/config.json', typedHttp, {
      servers: at('mcp', 'servers'),
    }),
    own('zero', join(config, 'zero'), 'config.json', typedHttp, {
      servers: at('mcp', 'servers'),
    }),
    // Maki names servers `^[A-Za-z0-9-]{1,64}$`, which Crystal's names already are.
    own('maki', join(config, 'maki'), 'mcp.toml', address, {
      format: 'toml',
      servers: at('mcp'),
    }),
    own('reasonix', join(home, '.reasonix'), 'config.toml', typedHttp, {
      format: 'toml-list',
      servers: at('plugins'),
    }),
    own(
      'goose',
      join(config, 'goose'),
      'config.yaml',
      ({ name, url }) => ({
        name,
        type: 'streamable_http',
        uri: url,
        enabled: true,
      }),
      { format: 'yaml', servers: at('extensions') },
    ),
    own(
      'hermes',
      env.HERMES_HOME || join(home, '.hermes'),
      'config.yaml',
      address,
      {
        format: 'yaml',
        servers: at('mcp_servers'),
      },
    ),
  ];
}
