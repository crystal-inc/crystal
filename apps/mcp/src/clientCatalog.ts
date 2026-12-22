import { existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, extname, join, resolve } from 'node:path';
import { isJsonObject } from '@repo/api-contracts/mcp-host/relay';
import type {
  McpServerEntry,
  McpSetupClient,
} from '@repo/api-contracts/mcp-host/client-setup';

export type McpAddress = Pick<McpServerEntry, 'name' | 'url'>;

/**
 * Where one agent app keeps its user-level MCP servers on this computer, and the entry it reads for a
 * server reached by address. Each fact is checked against the app's own CLI, its documentation,
 * or a maintained catalogue of agent configurations; none is guessed.
 */
export interface ClientDefinition {
  readonly client: McpSetupClient;
  /** Present once the client has been installed and run on this computer. */
  readonly marker: string;
  readonly path: string;
  readonly format: 'json' | 'toml' | 'yaml';
  /** Lists identify servers by their name field instead of a map key. */
  readonly namedList?: boolean;
  /** A client that must initialize its own defaults before we edit the file. */
  readonly requiresFile?: boolean;
  /** Another user-level server map that can shadow an entry in the main file. */
  readonly secondaryPath?: string;
  /** Configuration files whose simultaneous presence prevents the client from starting. */
  readonly ambiguous?: boolean;
  /** Where the servers sit in the parsed configuration. */
  readonly servers: (config: Record<string, unknown>) => readonly string[];
  /** The entry exactly as this client stores it. */
  readonly stored: 'stdio' | ((entry: McpAddress) => Record<string, unknown>);
  /** Apps that run on this client's configuration, found by the start of their bundle name. */
  readonly via: readonly { readonly name: string; readonly bundle: string }[];
  /** Top-level settings the client will not start without, written where missing (JSON). */
  readonly required?: Readonly<Record<string, unknown>>;
}

const CONDUCTOR = { name: 'Conductor', bundle: 'Conductor' };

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
    Omit<ClientDefinition, 'client' | 'path' | 'marker' | 'via' | 'stored'>
  > = {},
): ClientDefinition {
  return {
    client,
    marker: directory,
    path: join(directory, file),
    format: 'json',
    servers: at('mcpServers'),
    stored,
    via: [],
    ...options,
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
  readonly executables?: readonly string[];
  readonly owned?: readonly string[];
  readonly confirmed?: boolean;
}

/** Electron uses roaming app data on Windows, Application Support on macOS and XDG on Linux. */
function clientDirectories() {
  const home = homedir();
  const config = process.env.XDG_CONFIG_HOME || join(home, '.config');
  const support =
    process.platform === 'win32'
      ? process.env.APPDATA || join(home, 'AppData/Roaming')
      : process.platform === 'darwin'
        ? join(home, 'Library/Application Support')
        : config;
  return { home, config, support, code: join(support, 'Code/User') };
}

function codeExecutables(): string[] {
  if (process.platform === 'linux')
    return ['/usr/share/code/code', '/snap/bin/code'];
  if (process.platform !== 'win32') return [];
  const local = process.env.LOCALAPPDATA || join(homedir(), 'AppData/Local');
  return [join(local, 'Programs'), process.env.ProgramFiles]
    .filter((directory): directory is string => !!directory)
    .map((directory) => join(directory, 'Microsoft VS Code/Code.exe'));
}

export function installEvidence(): Readonly<
  Record<McpSetupClient, InstallEvidence>
> {
  const { code } = clientDirectories();
  const extensions = join(code, 'globalStorage');
  return {
    'claude-code': { commands: ['claude'] },
    codex: { apps: ['Codex'], commands: ['codex'] },
    cursor: { apps: ['Grok Build', 'Cursor'], commands: ['cursor'] },
    'claude-desktop': { apps: ['Claude'] },
    // `code` is also what Cursor and others install as their command, so only the app counts.
    vscode: {
      apps: ['Visual Studio Code', 'Visual Studio Code - Insiders'],
      executables: codeExecutables(),
    },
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
    auggie: { commands: ['auggie'] },
    autohand: { commands: ['autohand'] },
    'crow-cli': { commands: ['crow-cli'] },
    dimcode: { commands: ['dimcode', 'dim'], confirmed: true },
    junie: { commands: ['junie'], apps: ['Junie', 'junie'] },
    kimchi: { commands: ['kimchi'] },
    'minimax-code': { commands: ['mcode'] },
    nova: { commands: ['nova'], confirmed: true },
    poolside: { commands: ['pool'], confirmed: true },
    qoder: { commands: ['qoder', 'qodercli'] },
    sigit: { commands: ['sigit'] },
    stakpak: { commands: ['stakpak'] },
  };
}

const address = ({ url }: McpAddress) => ({ url });
const typedHttp = ({ url }: McpAddress) => ({ type: 'http', url });

function autohandDefinition(
  home: string,
  env: NodeJS.ProcessEnv,
): ClientDefinition {
  const override = env.AUTOHAND_CONFIG;
  const directory = override
    ? dirname(resolve(override))
    : env.AUTOHAND_HOME || join(home, '.autohand');
  const existing = ['config.toml', 'config.yaml', 'config.yml', 'config.json']
    .map((file) => join(directory, file))
    .filter((file) => existsSync(file));
  const path = override
    ? resolve(override)
    : (existing[0] ?? join(directory, 'config.json'));
  const extension = extname(path).toLowerCase();
  return {
    ...own(
      'autohand',
      directory,
      '',
      ({ url }) => ({ transport: 'http', url }),
      {
        format:
          extension === '.toml'
            ? 'toml'
            : extension === '.yaml' || extension === '.yml'
              ? 'yaml'
              : 'json',
        servers: at('mcp', 'servers'),
        namedList: true,
        ambiguous: existing.length > 1,
      },
    ),
    path,
  };
}

export function clientDefinitions(): readonly ClientDefinition[] {
  const { home, config, support, code } = clientDirectories();
  const env = process.env;
  const codexDirectory = env.CODEX_HOME || join(home, '.codex');
  const claudePath = env.CLAUDE_CONFIG_DIR
    ? join(env.CLAUDE_CONFIG_DIR, '.claude.json')
    : join(home, '.claude.json');
  // Cline 4 keeps one file for its extension and CLI; older extensions kept theirs in VS Code.
  const clineHome = join(home, '.cline');
  const clineExtension = join(code, 'globalStorage/saoudrizwan.claude-dev');
  const clineShared = existsSync(clineHome) || !existsSync(clineExtension);
  const opencode = join(config, 'opencode');
  const kilo = join(config, 'kilo');
  const mimo = join(config, 'mimocode');
  const amp = join(config, 'amp');
  const nova = keptFile(join(home, '.nova'), join(home, '.compass'));
  const stakpak = join(home, '.stakpak');
  const stakpakPath = keptFile(
    join(stakpak, 'mcp.toml'),
    join(stakpak, 'mcp.json'),
  );
  const kimchiOverride = env.KIMCHI_CODING_AGENT_DIR;
  const kimchi =
    kimchiOverride && kimchiOverride !== env.KIMCHI_CODING_AGENT_DIR_DERIVED
      ? resolve(kimchiOverride.replace(/^~(?=\/|$)/, () => home))
      : join(home, '.config/kimchi/harness');
  const grokHome = env.GROK_HOME || join(home, '.grok');
  return [
    {
      client: 'claude-code',
      marker: claudePath,
      path: claudePath,
      format: 'json',
      servers: at('mcpServers'),
      stored: typedHttp,
      via: [CONDUCTOR],
    },
    {
      client: 'codex',
      marker: codexDirectory,
      path: join(codexDirectory, 'config.toml'),
      format: 'toml',
      servers: at('mcp_servers'),
      stored: address,
      via: [{ name: 'Codex app', bundle: 'Codex' }, CONDUCTOR],
    },
    // Cursor's desktop app is Grok Build now; its settings stay where Cursor kept them.
    own('cursor', join(home, '.cursor'), 'mcp.json', address),
    own(
      'claude-desktop',
      join(support, 'Claude'),
      'claude_desktop_config.json',
      'stdio',
    ),
    own('vscode', code, 'mcp.json', typedHttp, {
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
      { format: 'toml', namedList: true, servers: at('mcp_servers') },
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
    own(
      'zed',
      process.platform === 'win32' ? join(support, 'Zed') : join(config, 'zed'),
      'settings.json',
      address,
      {
        servers: at('context_servers'),
      },
    ),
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
      format: 'toml',
      namedList: true,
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
    own('auggie', join(home, '.augment'), 'settings.json', typedHttp),
    autohandDefinition(home, env),
    own(
      'crow-cli',
      join(home, '.agents/crow'),
      'config.yaml',
      ({ url }) => ({ transport: 'http', url }),
      {
        format: 'yaml',
        requiresFile: true,
      },
    ),
    own(
      'dimcode',
      env.DIMCODE_HOME || join(home, '.dimcode/v2'),
      'mcp.json',
      typedHttp,
    ),
    own(
      'junie',
      env.JUNIE_HOME || join(home, '.junie'),
      'mcp/mcp.json',
      address,
    ),
    own('kimchi', kimchi, 'mcp.json', address),
    own(
      'minimax-code',
      env.MINIMAX_DATA_DIR || join(home, '.minimax'),
      'mcp.json',
      typedHttp,
    ),
    own(
      'nova',
      nova,
      'config.json',
      ({ url }) => ({ type: 'http', url, scope: 'user' }),
      {
        secondaryPath: join(nova, '.mcp.json'),
      },
    ),
    own(
      'poolside',
      join(config, 'poolside'),
      'settings.yaml',
      ({ url }) => ({ transport: { type: 'http', url } }),
      {
        format: 'yaml',
        servers: at('mcp_servers'),
      },
    ),
    own('qoder', join(home, '.qoder'), 'settings.json', typedHttp),
    own(
      'sigit',
      env.SIGIT_CONFIG_DIR || join(home, '.config/sigit'),
      'mcp.toml',
      address,
      {
        format: 'toml',
        namedList: true,
        servers: at('server'),
      },
    ),
    own(
      'stakpak',
      stakpak,
      stakpakPath.endsWith('.json') ? 'mcp.json' : 'mcp.toml',
      address,
      {
        format: stakpakPath.endsWith('.json') ? 'json' : 'toml',
      },
    ),
  ];
}
