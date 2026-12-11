import { randomBytes, randomUUID } from 'node:crypto';
import { constants, existsSync } from 'node:fs';
import {
  access,
  chmod,
  mkdir,
  readdir,
  readFile,
  realpath,
  rename,
  rm,
  stat,
  writeFile,
} from 'node:fs/promises';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import {
  applyEdits,
  modify,
  parse as parseJsonc,
  type ParseError,
  type ParseOptions,
} from 'jsonc-parser';
import { parse, stringify } from 'smol-toml';
import { lock } from 'proper-lockfile';
import { parse as parseYaml, parseDocument } from 'yaml';
import { isJsonObject } from '@repo/api-contracts/mcp-host/relay';
import { CRYSTAL_MCP_SERVER_NAME_PATTERN } from '@repo/shared/crystal-mcp-server-name';
import { commandDirectories } from '@repo/shared/node/command-directories';
import type {
  McpClientConfiguration,
  McpClientStatus,
  McpServerEntry,
  McpSetupClient,
} from '@repo/api-contracts/mcp-host/client-setup';
import {
  clientDefinitions,
  installEvidence,
  type ClientDefinition,
} from './clientCatalog.js';

async function readOptional(path: string): Promise<string | undefined> {
  try {
    return await readFile(path, 'utf8');
  } catch (error) {
    if (isJsonObject(error) && error.code === 'ENOENT') return undefined;
    throw error;
  }
}

/**
 * Replace a configuration file atomically. A file kept as a symlink (dotfiles managed by stow or
 * chezmoi) is written where it points, so the link stays; an existing file keeps its permissions,
 * a new one is private to the user.
 */
async function replaceFile(
  path: string,
  previous: string | undefined,
  content: string,
) {
  if (previous === content) return;
  await mkdir(dirname(path), { recursive: true, mode: 0o700 });
  const mode = await stat(path).then(
    (existing) => existing.mode & 0o777,
    () => 0o600,
  );
  const temporary = path + '.' + randomUUID() + '.tmp';
  try {
    await writeFile(temporary, content, { flag: 'wx', mode });
    await chmod(temporary, mode);
    if ((await readOptional(path)) !== previous)
      throw new Error('CLIENT_CONFIGURATION_CHANGED');
    await rename(temporary, path);
  } finally {
    await rm(temporary, { force: true });
  }
}

export async function localClientCredential(
  dataDirectory: string,
): Promise<string> {
  await mkdir(dataDirectory, { recursive: true, mode: 0o700 });
  const path = join(dataDirectory, 'client-token');
  try {
    await writeFile(path, randomBytes(32).toString('base64url'), {
      flag: 'wx',
      mode: 0o600,
    });
  } catch (error) {
    if (!isJsonObject(error) || error.code !== 'EEXIST') throw error;
  }
  await chmod(path, 0o600);
  return readLocalClientCredential(dataDirectory);
}

export async function readLocalClientCredential(
  dataDirectory: string,
): Promise<string> {
  const token = (
    await readFile(join(dataDirectory, 'client-token'), 'utf8')
  ).trim();
  if (!/^[\w-]{43}$/.test(token))
    throw new Error('MCP_CLIENT_CREDENTIAL_INVALID');
  return token;
}

/**
 * How agents reach this installation: the relay's address for every client that can take one,
 * and, for Claude's desktop app, whose settings file takes only a local command, the stdio bridge.
 * The command names the app bundle's `local-ai/bin/node`, a launcher for the Node runtime that
 * build installs, so it keeps working across Node updates. Without the launcher (tests, a bare
 * build) the running runtime is named.
 */
export function localServerEntry(
  entrypoint: string,
  connectionPath: string,
  name: string,
  origin: string,
): McpServerEntry {
  if (!CRYSTAL_MCP_SERVER_NAME_PATTERN.test(name))
    throw new Error('MCP_CLIENT_NAME_INVALID');
  const launcher = join(dirname(entrypoint), 'bin', 'node');
  return {
    name,
    url: `${origin}/mcp`,
    command: existsSync(launcher) ? launcher : process.execPath,
    args: [entrypoint, '--stdio', '--connection', connectionPath],
  };
}

/** The fields that say how an entry reaches Crystal; any other field is the user's or the app's. */
const ADDRESS_FIELDS = [
  'url',
  'httpUrl',
  'serverUrl',
  'uri',
  'command',
  'args',
  'type',
  'transport',
] as const;

function addressOf(entry: Record<string, unknown>): Record<string, unknown> {
  return Object.fromEntries(
    ADDRESS_FIELDS.filter((field) => field in entry).map((field) => [
      field,
      entry[field],
    ]),
  );
}

/** Both reach Crystal by address, or both through the stdio bridge. */
function sameKind(a: Record<string, unknown>, b: Record<string, unknown>) {
  return (typeof a.command === 'string') === (typeof b.command === 'string');
}

/** The entry reaches Crystal exactly as this installation's would, whatever else it holds. */
function reachesBy(current: unknown, fresh: Record<string, unknown>): boolean {
  return (
    isJsonObject(current) &&
    sameKind(current, fresh) &&
    Object.entries(addressOf(fresh)).every(([field, value]) =>
      isDeepStrictEqual(current[field], value),
    )
  );
}

const LOOPBACK_MCP = /^http:\/\/127\.0\.0\.1:\d{1,5}\/mcp$/;

/**
 * An entry this installation owns. Each installation has a name of its own (`crystal`,
 * `crystal-dev-3111`), so under that name a loopback Crystal address is ours whatever port it
 * names; so is the stdio bridge to this installation's connection, which older builds wrote.
 */
function managedEntry(entry: unknown, connectionPath: string): boolean {
  if (!isJsonObject(entry)) return false;
  const address = entry.url ?? entry.httpUrl ?? entry.serverUrl ?? entry.uri;
  if (typeof address === 'string')
    return LOOPBACK_MCP.test(address) && entry.command === undefined;
  return (
    typeof entry.command === 'string' &&
    Array.isArray(entry.args) &&
    typeof entry.args[0] === 'string' &&
    entry.args[0].endsWith('/mcp.mjs') &&
    entry.args[1] === '--stdio' &&
    entry.args[2] === '--connection' &&
    entry.args[3] === connectionPath
  );
}

/** Only a definite absence counts: an unreadable path may still be live. */
async function gone(path: string): Promise<boolean> {
  try {
    await access(path);
    return false;
  } catch (error) {
    return isJsonObject(error) && error.code === 'ENOENT';
  }
}

/**
 * Crystal registrations whose installation is gone: the stdio bridge's Node command, its
 * `mcp.mjs` or its connection file no longer exists (a deleted app or dev slot). Entries Crystal
 * did not write, addresses (nothing on disk says they are gone) and live installations are kept.
 */
async function staleRegistrations(
  servers: Record<string, unknown>,
  keep: string,
): Promise<ReadonlySet<string>> {
  const stale = new Set<string>();
  for (const [name, entry] of Object.entries(servers)) {
    if (
      name === keep ||
      !CRYSTAL_MCP_SERVER_NAME_PATTERN.test(name) ||
      !isJsonObject(entry)
    )
      continue;
    const { command, args } = entry;
    if (
      typeof command !== 'string' ||
      !Array.isArray(args) ||
      args.length !== 4 ||
      typeof args[0] !== 'string' ||
      !args[0].endsWith('/mcp.mjs') ||
      args[1] !== '--stdio' ||
      args[2] !== '--connection' ||
      typeof args[3] !== 'string'
    )
      continue;
    const absent = await Promise.all([command, args[0], args[3]].map(gone));
    if (absent.includes(true)) stale.add(name);
  }
  return stale;
}

function withoutNames(
  servers: Record<string, unknown>,
  names: ReadonlySet<string>,
): Record<string, unknown> {
  return Object.fromEntries(
    Object.entries(servers).filter(([name]) => !names.has(name)),
  );
}

async function exists(path: string, mode = constants.F_OK): Promise<boolean> {
  try {
    await access(path, mode);
    return true;
  } catch {
    return false;
  }
}

/** What is on this Mac to tell installed apps by: its app bundles and where its CLIs are. */
interface Installed {
  readonly bundles: readonly string[];
  readonly commands: readonly string[];
}

/** Where to look for installed apps: Applications folders, and the places CLIs install to. */
export interface SearchPlaces {
  readonly applications: readonly string[];
  readonly commands: readonly string[];
}

export function searchPlaces(): SearchPlaces {
  return {
    applications: applicationDirectories(),
    commands: [...commandDirectories()],
  };
}

async function lookAround(places: SearchPlaces): Promise<Installed> {
  return {
    bundles: await applicationBundles(places.applications),
    commands: places.commands,
  };
}

/**
 * The app itself is on this Mac (see `InstallEvidence`): its bundle, its CLI, or a path only it
 * creates. Its configuration directory alone does not count.
 */
async function installed(
  definition: ClientDefinition,
  around: Installed,
): Promise<boolean> {
  const evidence = installEvidence()[definition.client];
  if (evidence.apps?.some((app) => around.bundles.includes(`${app}.app`)))
    return true;
  for (const path of evidence.owned ?? []) if (await exists(path)) return true;
  for (const command of evidence.commands ?? [])
    for (const directory of around.commands)
      if (await exists(join(directory, command), constants.X_OK))
        return !evidence.confirmed || (await exists(definition.marker));
  return false;
}

/** The servers object of a client's configuration, or an error when it is not one we can edit. */
function readServers(
  definition: ClientDefinition,
  previous: string | undefined,
): {
  config: Record<string, unknown>;
  path: readonly string[];
  servers: Record<string, unknown>;
} {
  let config: unknown;
  if (definition.format === 'json') {
    const errors: ParseError[] = [];
    config = parseJsonc(previous ?? '{}', errors, JSONC);
    if (errors.length > 0) throw new Error('INVALID_CLIENT_CONFIGURATION');
  } else if (definition.format === 'yaml')
    config = previous?.trim() ? parseYaml(previous) : {};
  else config = parseToml(previous ?? '');
  if (!isJsonObject(config)) throw new Error('INVALID_CLIENT_CONFIGURATION');
  const path = definition.servers(config);
  if (definition.format === 'toml-list') {
    // Each element names itself; read them by name, as every other client keys them.
    const list = config[path[0]!] ?? [];
    if (!Array.isArray(list)) throw new Error('INVALID_CLIENT_CONFIGURATION');
    const servers: Record<string, unknown> = {};
    for (const element of list) {
      if (!isJsonObject(element) || typeof element.name !== 'string')
        throw new Error('INVALID_CLIENT_CONFIGURATION');
      const { name, ...rest } = element;
      servers[name] = rest;
    }
    return { config, path, servers };
  }
  let servers: unknown = config;
  for (const key of path) {
    if (!isJsonObject(servers)) throw new Error('INVALID_CLIENT_CONFIGURATION');
    servers = servers[key];
    if (servers === undefined) break;
  }
  if (servers !== undefined && !isJsonObject(servers))
    throw new Error('INVALID_CLIENT_CONFIGURATION');
  return { config, path, servers: servers ?? {} };
}

/** JSON as agent apps write it: comments allowed, and a trailing comma. */
const JSONC: ParseOptions = { allowTrailingComma: true };

/**
 * The configuration with this installation's entry written in, keeping every other setting, the
 * comments and the file's own layout. The edit is checked semantically before it is written.
 */
function updateJson(
  previous: string | undefined,
  config: Record<string, unknown>,
  path: readonly string[],
  entry: Record<string, unknown>,
  name: string,
  required: Readonly<Record<string, unknown>> = {},
  stale: ReadonlySet<string> = new Set(),
): string {
  const formatting = {
    formattingOptions: { insertSpaces: true, tabSize: 2, eol: '\n' },
  };
  let next = previous ?? '{}\n';
  // Top-level settings the client refuses to start without, added only where missing.
  const added = Object.fromEntries(
    Object.entries(required).filter(([key]) => !Object.hasOwn(config, key)),
  );
  for (const [key, value] of Object.entries(added))
    next = applyEdits(next, modify(next, [key], value, formatting));
  next = applyEdits(next, modify(next, [...path, name], entry, formatting));
  for (const gone of stale)
    next = applyEdits(
      next,
      modify(next, [...path, gone], undefined, formatting),
    );
  const errors: ParseError[] = [];
  const parsed: unknown = parseJsonc(next, errors, JSONC);
  if (
    errors.length > 0 ||
    !isDeepStrictEqual(
      parsed,
      withEntry({ ...config, ...added }, path, name, entry, stale),
    )
  )
    throw new Error('INVALID_CLIENT_CONFIGURATION');
  return next.endsWith('\n') ? next : next + '\n';
}

function withEntry(
  value: Record<string, unknown>,
  path: readonly string[],
  name: string,
  entry: Record<string, unknown>,
  stale: ReadonlySet<string> = new Set(),
): Record<string, unknown> {
  const [key, ...rest] = path;
  if (key === undefined)
    return { ...withoutNames(value, stale), [name]: entry };
  const child = value[key];
  return {
    ...value,
    [key]: withEntry(
      isJsonObject(child) ? child : {},
      rest,
      name,
      entry,
      stale,
    ),
  };
}

/**
 * A TOML document as ordinary objects. smol-toml returns null-prototype tables, which
 * `isDeepStrictEqual` never matches against the plain objects an edit is validated against.
 */
function parseToml(text: string): Record<string, unknown> {
  return withObjectPrototype(parse(text)) as Record<string, unknown>;
}

function withObjectPrototype(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(withObjectPrototype);
  if (
    value === null ||
    typeof value !== 'object' ||
    Object.getPrototypeOf(value) !== null
  )
    return value;
  return Object.fromEntries(
    Object.entries(value).map(([key, item]) => [
      key,
      withObjectPrototype(item),
    ]),
  );
}

const escapeRegExp = (value: string) =>
  value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * A TOML file keeping each server as its own `[<key>.<name>]` table (Codex, Grok Build, Maki).
 * Other settings and comments stay verbatim; the edited document is validated semantically.
 */
function updateServerTables(
  previous: string,
  key: string,
  entry: Record<string, unknown>,
  name: string,
  stale: ReadonlySet<string> = new Set(),
): string {
  const config = parseToml(previous);
  const candidate: unknown = config[key];
  const servers = isJsonObject(candidate) ? candidate : {};
  if (isDeepStrictEqual(servers[name], entry) && stale.size === 0)
    return previous;
  // Unsupported inline/table spellings stay intact and fail the validation below.
  const table = new RegExp(
    `^\\s*\\[\\s*${escapeRegExp(key)}\\.(?:"([^"\\n]+)"|'([^'\\n]+)'|([\\w-]+))(?=\\.|\\s*\\])`,
  );
  let skip = false;
  const kept = previous
    .split(/\r?\n/)
    .filter((line) => {
      if (/^\s*\[/.test(line)) {
        const match = table.exec(line);
        const found = match?.[1] ?? match?.[2] ?? match?.[3];
        skip = found === name || (found !== undefined && stale.has(found));
      }
      return !skip;
    })
    .join('\n');
  const next =
    (kept.trimEnd() ? kept.trimEnd() + '\n\n' : '') +
    stringify({ [key]: { [name]: entry } });
  const expected = {
    ...config,
    [key]: { ...withoutNames(servers, stale), [name]: entry },
  };
  if (!isDeepStrictEqual(parseToml(next), expected))
    throw new Error('INVALID_CLIENT_CONFIGURATION');
  return next;
}

/**
 * A TOML array of tables whose elements name themselves (Mistral Vibe's `[[mcp_servers]]`,
 * Reasonix's `[[plugins]]`). The element of this name — with any `[<key>.*]` subtable under it —
 * is replaced; other settings and comments stay verbatim, and the edited document is validated
 * semantically before it is written.
 */
function updateServerList(
  previous: string,
  key: string,
  entry: Record<string, unknown>,
  name: string,
  stale: ReadonlySet<string> = new Set(),
): string {
  const config = parseToml(previous);
  const list: unknown = config[key];
  const servers = Array.isArray(list) ? list : [];
  const element = { name, ...entry };
  const escaped = escapeRegExp(key);
  // Split into the part before any header and one group per header (subtables join their element).
  const groups: string[][] = [[]];
  for (const line of previous.split(/\r?\n/)) {
    const header = /^\s*\[/.test(line);
    const subtable = new RegExp(`^\\s*\\[\\s*${escaped}\\s*\\.`).test(line);
    if (header && !(subtable && groups.length > 1)) groups.push([]);
    groups[groups.length - 1]!.push(line);
  }
  const ours = (group: readonly string[]) => {
    if (!new RegExp(`^\\s*\\[\\[\\s*${escaped}\\s*\\]\\]`).test(group[0] ?? ''))
      return false;
    const parsed: unknown = parseToml(group.join('\n'))[key];
    const own =
      Array.isArray(parsed) && isJsonObject(parsed[0])
        ? parsed[0].name
        : undefined;
    return own === name || (typeof own === 'string' && stale.has(own));
  };
  const kept = groups
    .filter((group, index) => index === 0 || !ours(group))
    .flat()
    .join('\n');
  // The element as its own array table, subtables (`[<key>.auth]`) included.
  const next =
    (kept.trimEnd() ? kept.trimEnd() + '\n\n' : '') +
    stringify({ [key]: [element] });
  const expected = {
    ...config,
    [key]: [
      ...servers.filter(
        (server) =>
          !(
            isJsonObject(server) &&
            (server.name === name ||
              (typeof server.name === 'string' && stale.has(server.name)))
          ),
      ),
      element,
    ],
  };
  if (!isDeepStrictEqual(parseToml(next), expected))
    throw new Error('INVALID_CLIENT_CONFIGURATION');
  return next.endsWith('\n') ? next : next + '\n';
}

/**
 * A YAML configuration with this installation's entry written in under the servers map (Goose,
 * Hermes), keeping comments and every other setting, validated semantically before it is written.
 */
function updateYaml(
  previous: string | undefined,
  config: Record<string, unknown>,
  path: readonly string[],
  entry: Record<string, unknown>,
  name: string,
  stale: ReadonlySet<string> = new Set(),
): string {
  const document = parseDocument(previous?.trim() ? previous : '{}');
  if (document.errors.length > 0)
    throw new Error('INVALID_CLIENT_CONFIGURATION');
  document.setIn([...path, name], document.createNode(entry));
  for (const gone of stale) document.deleteIn([...path, gone]);
  const next = String(document);
  if (
    !isDeepStrictEqual(
      parseYaml(next),
      withEntry(config, path, name, entry, stale),
    )
  )
    throw new Error('INVALID_CLIENT_CONFIGURATION');
  return next;
}

/** Where a Mac keeps its apps. */
export function applicationDirectories(): readonly string[] {
  return ['/Applications', join(homedir(), 'Applications')];
}

async function applicationBundles(
  directories: readonly string[],
): Promise<readonly string[]> {
  const found = await Promise.all(
    directories.map((directory) =>
      readdir(directory).catch((): string[] => []),
    ),
  );
  return found.flat().filter((name) => name.endsWith('.app'));
}

/**
 * Whether each known client is on this Mac, what its configuration holds for Crystal, and which
 * apps found here run on it.
 */
export async function inspectLocalClients(
  entry: McpServerEntry,
  connectionPath: string,
  places: SearchPlaces = searchPlaces(),
): Promise<McpClientStatus[]> {
  const around = await lookAround(places);
  const results: McpClientStatus[] = [];
  for (const definition of clientDefinitions()) {
    const { client } = definition;
    const via = definition.via
      .filter((app) =>
        around.bundles.some((bundle) => bundle.startsWith(app.bundle)),
      )
      .map((app) => app.name);
    try {
      if (!(await installed(definition, around))) {
        results.push({ client, installed: false, status: 'absent', via });
        continue;
      }
      const { servers } = readServers(
        definition,
        await readOptional(definition.path),
      );
      const current = servers[entry.name];
      results.push({
        client,
        installed: true,
        status:
          current === undefined
            ? 'absent'
            : !managedEntry(current, connectionPath)
              ? 'conflict'
              : reachesBy(current, definition.stored(entry))
                ? 'configured'
                : 'outdated',
        via,
      });
    } catch {
      results.push({ client, installed: true, status: 'failed', via });
    }
  }
  return results;
}

/**
 * Write this installation's entry into client configurations. With a list, into exactly those
 * clients (the user chose them). With `existing`, only where this installation's entry already
 * is but reaches Crystal another way (an older build's stdio bridge, a moved port) — keeping an
 * entry working is not adding one, so this runs on every start whatever the user chose. A name
 * held by anything that is not this installation's Crystal is never overwritten, and other
 * servers and settings are kept.
 */
export async function configureLocalClients(
  entry: McpServerEntry,
  connectionPath: string,
  clients: readonly McpSetupClient[] | 'existing',
  places: SearchPlaces = searchPlaces(),
): Promise<McpClientConfiguration[]> {
  const repairOnly = clients === 'existing';
  const results: McpClientConfiguration[] = [];
  const definitions = clientDefinitions();
  // Chosen clients answer in the order they were asked for.
  const selected = repairOnly
    ? definitions
    : clients.flatMap((client) =>
        definitions.filter((definition) => definition.client === client),
      );
  const around = repairOnly ? undefined : await lookAround(places);
  for (const definition of selected) {
    const { client } = definition;
    // A configuration kept as a symlink is edited where it points.
    const path = await realpath(definition.path).catch(() => definition.path);
    let release: (() => Promise<void>) | undefined;
    try {
      // A repair keeps an entry already in a configuration working, installed or not; it never
      // creates a configuration file the client does not have yet, and leaves a file without
      // Crystal's entry untouched (not even locked).
      if (repairOnly) {
        const text = await readOptional(path);
        if (text === undefined) continue;
        let held = false;
        try {
          held =
            readServers(definition, text).servers[entry.name] !== undefined;
        } catch {
          held = false;
        }
        if (!held) continue;
      } else if (!(await installed(definition, around!))) {
        results.push({ client, status: 'not-installed' });
        continue;
      }
      await mkdir(dirname(path), { recursive: true, mode: 0o700 });
      release = await lock(path, {
        realpath: false,
        retries: { retries: 30, minTimeout: 50, maxTimeout: 100 },
      });
      const previous = await readOptional(path);
      const {
        config,
        path: serversPath,
        servers,
      } = readServers(definition, previous);
      const current = servers[entry.name];
      const ours =
        current !== undefined && managedEntry(current, connectionPath);
      if (repairOnly && !ours) continue;
      if (current !== undefined && !ours) {
        results.push({ client, status: 'conflict' });
        continue;
      }
      const fresh = definition.stored(entry);
      // Registrations of deleted apps and dev slots go whenever Crystal writes here.
      const stale = await staleRegistrations(servers, entry.name);
      if (repairOnly && reachesBy(current, fresh) && stale.size === 0) continue;
      // Crystal's own entry keeps whatever the user set on it (disabled, timeouts, headers);
      // only how it reaches Crystal changes. An entry of another kind (an older stdio bridge
      // becoming an address) is written anew.
      const stored =
        ours && isJsonObject(current) && sameKind(current, fresh)
          ? { ...current, ...addressOf(fresh) }
          : fresh;
      const key = serversPath[0]!;
      const next =
        definition.format === 'toml'
          ? updateServerTables(previous ?? '', key, stored, entry.name, stale)
          : definition.format === 'toml-list'
            ? updateServerList(previous ?? '', key, stored, entry.name, stale)
            : definition.format === 'yaml'
              ? updateYaml(
                  previous,
                  config,
                  serversPath,
                  stored,
                  entry.name,
                  stale,
                )
              : updateJson(
                  previous,
                  config,
                  serversPath,
                  stored,
                  entry.name,
                  definition.required,
                  stale,
                );
      await replaceFile(path, previous, next);
      results.push({ client, status: 'configured' });
    } catch {
      results.push({ client, status: 'failed' });
    } finally {
      await release?.();
    }
  }
  return results;
}
