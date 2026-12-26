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
import { homedir, tmpdir } from 'node:os';
import { basename, dirname, join, sep } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import {
  applyEdits,
  createScanner,
  findNodeAtLocation,
  getNodeValue,
  modify,
  parse as parseJsonc,
  parseTree,
  type Node as JsonNode,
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
  type McpAddress,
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
    command:
      process.platform === 'darwin' && existsSync(launcher)
        ? launcher
        : process.execPath,
    args: [entrypoint, '--stdio', '--connection', connectionPath],
  };
}

function storedEntry(definition: ClientDefinition, entry: McpServerEntry) {
  return definition.stored === 'stdio'
    ? { command: entry.command, args: entry.args }
    : definition.stored(entry);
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

function withAddress(
  current: Record<string, unknown>,
  fresh: Record<string, unknown>,
) {
  if (!sameKind(current, fresh)) return fresh;
  const address = addressOf(fresh);
  if (isJsonObject(fresh.transport) && isJsonObject(current.transport))
    address.transport = { ...current.transport, ...fresh.transport };
  return { ...current, ...address };
}

const LOOPBACK_MCP = /^http:\/\/127\.0\.0\.1:\d{1,5}\/mcp$/;

// Older stdio workers could persist their own temporary script when moving the relay.
// Only reclaim the exact staged command from Crystal's managed Node runtime.
function stagedBridge(command: string, script: string): boolean {
  if (process.platform !== 'darwin') return false;
  const root =
    join(
      homedir(),
      'Library/Application Support/com.crystal.design/runtimes/node',
    ) + '/';
  const directory = dirname(script);
  const temporary = dirname(directory);
  return (
    command.startsWith(root) &&
    /^\d+\.\d+\.\d+\/(aarch64|x86_64)\/bin\/node$/.test(
      command.slice(root.length),
    ) &&
    (temporary === tmpdir() ||
      temporary === '/tmp' ||
      temporary === '/private/tmp' ||
      /^\/(?:private\/)?var\/folders\/[^/]+\/[^/]+\/T$/.test(temporary)) &&
    /^crystal-mcp-worker-[A-Za-z0-9]{6}$/.test(basename(directory)) &&
    basename(script) === 'mcp-worker.mjs'
  );
}

/**
 * An entry this installation owns. Each installation has a name of its own (`crystal`,
 * `crystal-dev-3111`), so under that name a loopback Crystal address is ours whatever port it
 * names; so is the stdio bridge to this installation's connection, which older builds wrote.
 */
function managedEntry(
  entry: unknown,
  connectionPath: string,
  fresh: Record<string, unknown>,
): boolean {
  if (!isJsonObject(entry)) return false;
  if (isJsonObject(fresh.transport) && entry.command === undefined) {
    const transport = entry.transport;
    return (
      isJsonObject(transport) &&
      typeof transport.url === 'string' &&
      LOOPBACK_MCP.test(transport.url) &&
      transport.command === undefined
    );
  }
  const address = entry.url ?? entry.httpUrl ?? entry.serverUrl ?? entry.uri;
  if (typeof address === 'string')
    return LOOPBACK_MCP.test(address) && entry.command === undefined;
  return (
    typeof entry.command === 'string' &&
    Array.isArray(entry.args) &&
    typeof entry.args[0] === 'string' &&
    (entry.args[0].endsWith(sep + 'mcp.mjs') ||
      (typeof fresh.command === 'string' &&
        entry.args.length === 4 &&
        stagedBridge(entry.command, entry.args[0]))) &&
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
  { servers, duplicateNames }: ReturnType<typeof readServers>,
  keep: string,
): Promise<ReadonlySet<string>> {
  const stale = new Set<string>();
  for (const [name, entry] of Object.entries(servers)) {
    if (
      name === keep ||
      duplicateNames.has(name) ||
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
      !args[0].endsWith(sep + 'mcp.mjs') ||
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

async function exists(path: string): Promise<boolean> {
  try {
    await access(path);
    return true;
  } catch {
    return false;
  }
}

/** What is on this computer to tell installed apps by: its app bundles and where its CLIs are. */
interface Installed {
  readonly bundles: readonly string[];
  readonly evidence: ReturnType<typeof installEvidence>;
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
    commands: commandDirectories({
      ...process.env,
      PATH: process.env.CRYSTAL_MCP_COMMAND_PATH ?? process.env.PATH,
    }),
  };
}

async function lookAround(places: SearchPlaces): Promise<Installed> {
  return {
    bundles: await applicationBundles(places.applications),
    evidence: installEvidence(),
    commands: places.commands,
  };
}

async function executable(path: string): Promise<boolean> {
  try {
    await access(path, constants.X_OK);
    return (await stat(path)).isFile();
  } catch {
    return false;
  }
}

/**
 * The app itself is on this computer (see `InstallEvidence`): its bundle, its CLI, or a path only it
 * creates. Its configuration directory alone does not count.
 */
async function installed(
  definition: ClientDefinition,
  around: Installed,
): Promise<boolean> {
  if (definition.requiresFile && !(await exists(definition.path))) return false;
  const evidence = around.evidence[definition.client];
  if (evidence.apps?.some((app) => around.bundles.includes(`${app}.app`)))
    return true;
  for (const path of evidence.owned ?? []) if (await exists(path)) return true;
  for (const path of evidence.executables ?? [])
    if (await executable(path)) return true;
  // npm publishes .cmd shims on Windows. These paths are inspected, never passed to a shell.
  const extensions =
    process.platform === 'win32' ? ['.exe', '.cmd', '.bat'] : [''];
  for (const command of evidence.commands ?? []) {
    for (const directory of around.commands) {
      for (const extension of extensions) {
        const path = join(directory, command + extension);
        if (await executable(path))
          return !evidence.confirmed || (await exists(definition.marker));
      }
    }
  }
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
  duplicateNames: Set<string>;
} {
  if (
    definition.ambiguous ||
    (definition.requiresFile && previous === undefined)
  )
    throw new Error('INVALID_CLIENT_CONFIGURATION');
  let config: unknown;
  let jsonTree: JsonNode | undefined;
  if (definition.format === 'json') {
    const errors: ParseError[] = [];
    jsonTree = parseTree(previous ?? '{}', errors, JSONC);
    if (errors.length > 0 || !jsonTree)
      throw new Error('INVALID_CLIENT_CONFIGURATION');
    config = withObjectPrototype(getNodeValue(jsonTree));
  } else if (definition.format === 'yaml')
    config = previous?.trim() ? parseYaml(previous) : {};
  else config = parseToml(previous ?? '');
  if (!isJsonObject(config)) throw new Error('INVALID_CLIENT_CONFIGURATION');
  const path = definition.servers(config);
  const duplicateNames = new Set<string>();
  const seen = new Set<string>();
  const recordName = (name: string) => {
    if (seen.has(name)) duplicateNames.add(name);
    seen.add(name);
  };
  if (jsonTree) {
    let container: JsonNode | undefined = jsonTree;
    for (const key of path) {
      const properties: JsonNode[] =
        container?.children?.filter(
          (node) =>
            node.type === 'property' && node.children?.[0]?.value === key,
        ) ?? [];
      if (properties.length > 1)
        throw new Error('INVALID_CLIENT_CONFIGURATION');
      container = properties[0]?.children?.[1];
    }
    if (container?.type === 'object')
      for (const property of container.children ?? [])
        recordName(property.children![0]!.value);
  }
  const servers = atPath(config, path);
  if (definition.namedList) {
    const list = servers === undefined ? [] : servers;
    if (!Array.isArray(list)) throw new Error('INVALID_CLIENT_CONFIGURATION');
    const byName: Record<string, unknown> = Object.create(null);
    for (const element of list) {
      if (!isJsonObject(element) || typeof element.name !== 'string')
        throw new Error('INVALID_CLIENT_CONFIGURATION');
      const { name, ...rest } = element;
      recordName(name);
      if (!Object.hasOwn(byName, name)) byName[name] = rest;
    }
    return { config, path, servers: byName, duplicateNames };
  }
  if (servers !== undefined && !isJsonObject(servers))
    throw new Error('INVALID_CLIENT_CONFIGURATION');
  return { config, path, servers: servers ?? {}, duplicateNames };
}

/** An entry in a second user file must never be shadowed, repaired or removed here. */
async function clientSettings(
  definition: ClientDefinition,
  previous: string | undefined,
) {
  const settings = readServers(definition, previous);
  if (definition.secondaryPath) {
    const other = await readOptional(definition.secondaryPath);
    if (other !== undefined) {
      const secondary = readServers(definition, other);
      for (const name of Object.keys(secondary.servers))
        settings.duplicateNames.add(name);
    }
  }
  return settings;
}

function assessServerEntry(
  { servers, duplicateNames }: ReturnType<typeof readServers>,
  name: string,
  connectionPath: string,
  fresh: Record<string, unknown>,
):
  | { status: 'absent' | 'conflict' }
  | { status: 'configured' | 'outdated'; current: Record<string, unknown> } {
  if (duplicateNames.has(name)) return { status: 'conflict' };
  if (!Object.hasOwn(servers, name)) return { status: 'absent' };
  const current = servers[name];
  if (!isJsonObject(current) || !managedEntry(current, connectionPath, fresh))
    return { status: 'conflict' };
  return {
    status: isDeepStrictEqual(current, withAddress(current, fresh))
      ? 'configured'
      : 'outdated',
    current,
  };
}

/** JSON as agent apps write it: comments allowed, and a trailing comma. */
const JSONC: ParseOptions = { allowTrailingComma: true };

/** Delete the property and its separator while keeping comments between servers. */
function removeJsonEntry(text: string, path: readonly string[]): string {
  const tree = parseTree(text, [], JSONC);
  const property = tree && findNodeAtLocation(tree, [...path])?.parent;
  const siblings = property?.parent?.children;
  if (!property || !siblings) return text;
  const scanner = createScanner(text, true);
  const separatorAfter = (offset: number) => {
    scanner.setPosition(offset);
    scanner.scan();
    const tokenOffset = scanner.getTokenOffset();
    return text[tokenOffset] === ','
      ? { offset: tokenOffset, length: 1, content: '' }
      : undefined;
  };
  const previous = siblings[siblings.indexOf(property) - 1];
  const comma =
    separatorAfter(property.offset + property.length) ??
    (previous && separatorAfter(previous.offset + previous.length));
  const edit = {
    offset: property.offset,
    length: property.length,
    content: '',
  };
  return applyEdits(text, comma ? [edit, comma] : [edit]);
}

/**
 * The configuration with this installation's entry written in, keeping every other setting, the
 * comments and the file's own layout. The edit is checked semantically before it is written.
 */
function updateJson(
  previous: string | undefined,
  config: Record<string, unknown>,
  path: readonly string[],
  entry: Record<string, unknown> | undefined,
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
  next = entry
    ? applyEdits(next, modify(next, [...path, name], entry, formatting))
    : removeJsonEntry(next, [...path, name]);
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
  entry: Record<string, unknown> | undefined,
  stale: ReadonlySet<string> = new Set(),
): Record<string, unknown> {
  const current = atPath(value, path);
  const updated = withoutNames(isJsonObject(current) ? current : {}, stale);
  if (entry === undefined) delete updated[name];
  else updated[name] = entry;
  return replaceAtPath(value, path, updated);
}

function atPath(
  config: Record<string, unknown>,
  path: readonly string[],
): unknown {
  let value: unknown = config;
  for (const key of path) {
    if (!isJsonObject(value)) throw new Error('INVALID_CLIENT_CONFIGURATION');
    value = value[key];
    if (value === undefined) break;
  }
  return value;
}

function replaceAtPath(
  config: Record<string, unknown>,
  path: readonly string[],
  next: Record<string, unknown> | unknown[] | undefined,
): Record<string, unknown> {
  const [key, ...rest] = path;
  if (key === undefined) {
    if (!isJsonObject(next)) throw new Error('INVALID_CLIENT_CONFIGURATION');
    return next;
  }
  const copy = { ...config };
  if (rest.length) {
    const child = config[key];
    const updated = replaceAtPath(isJsonObject(child) ? child : {}, rest, next);
    if (next === undefined && Object.keys(updated).length === 0)
      delete copy[key];
    else copy[key] = updated;
  } else if (next === undefined) delete copy[key];
  else copy[key] = next;
  return copy;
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
  entry: Record<string, unknown> | undefined,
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
      return !skip || (!entry && /^\s*#/.test(line));
    })
    .join('\n');
  const next = entry
    ? (kept.trimEnd() ? kept.trimEnd() + '\n\n' : '') +
      stringify({ [key]: { [name]: entry } })
    : kept;
  const parsed = parseToml(next);
  const updated = withEntry(servers, [], name, entry, stale);
  const expected = { ...config, [key]: updated };
  // An implicit table disappears when its last server is removed.
  if (
    !entry &&
    Object.keys(updated).length === 0 &&
    !Object.hasOwn(parsed, key)
  )
    delete expected[key];
  if (!isDeepStrictEqual(parsed, expected))
    throw new Error('INVALID_CLIENT_CONFIGURATION');
  return next;
}

type NamedServer = Record<string, unknown> & { name: string };

function serverList(config: Record<string, unknown>, path: readonly string[]) {
  // readServers has already checked each name and rejected malformed lists.
  return (atPath(config, path) ?? []) as NamedServer[];
}

function updatedList(
  servers: NamedServer[],
  entry: Record<string, unknown> | undefined,
  name: string,
  stale: ReadonlySet<string>,
) {
  const remaining = servers.filter(
    (server) => server.name !== name && !stale.has(server.name),
  );
  if (entry) remaining.push({ name, ...entry });
  return remaining;
}

/** Preserve other rows, their comments and any settings around a list of named servers. */
function updateNamedList(
  format: 'json' | 'yaml',
  previous: string | undefined,
  config: Record<string, unknown>,
  path: readonly string[],
  servers: NamedServer[],
  entry: Record<string, unknown> | undefined,
  name: string,
  stale: ReadonlySet<string> = new Set(),
) {
  const expected = replaceAtPath(
    config,
    path,
    updatedList(servers, entry, name, stale),
  );
  let next = previous?.trim() ? previous : '{}';
  const yaml = format === 'yaml' ? parseDocument(next) : null;
  if (yaml?.errors.length) throw new Error('INVALID_CLIENT_CONFIGURATION');
  const edit = (index: number, value?: NamedServer) => {
    const target = [...path, index];
    if (yaml) {
      if (!value) yaml.deleteIn(target);
      else if (yaml.hasIn(path)) yaml.addIn(path, yaml.createNode(value));
      else yaml.setIn(path, yaml.createNode([value]));
    } else {
      next = applyEdits(
        next,
        modify(next, target, value, {
          formattingOptions: { insertSpaces: true, tabSize: 2, eol: '\n' },
        }),
      );
    }
  };
  for (let i = servers.length - 1; i >= 0; i--) {
    const server = servers[i]!;
    if (server.name === name || stale.has(server.name)) edit(i);
  }
  if (entry) edit(-1, { name, ...entry });
  if (yaml) next = String(yaml);
  const errors: ParseError[] = [];
  const actual: unknown = yaml
    ? parseYaml(next)
    : parseJsonc(next, errors, JSONC);
  if (errors.length || !isDeepStrictEqual(actual, expected))
    throw new Error('INVALID_CLIENT_CONFIGURATION');
  return next.endsWith('\n') ? next : next + '\n';
}

/**
 * A TOML array of tables whose elements name themselves (Mistral Vibe's `[[mcp_servers]]`,
 * Reasonix's `[[plugins]]`). The element of this name, with any `[<key>.*]` subtable under it,
 * is replaced; other settings and comments stay verbatim, and the edited document is validated
 * semantically before it is written.
 */
function updateServerList(
  previous: string,
  path: readonly string[],
  servers: NamedServer[],
  entry: Record<string, unknown> | undefined,
  name: string,
  stale: ReadonlySet<string> = new Set(),
): string {
  const config = parseToml(previous);
  const key = path.join('.');
  const escaped = escapeRegExp(key);
  const remaining = updatedList(servers, entry, name, stale);
  // Some clients initialize an empty list inline. Keep that spelling when editing the array.
  const assignment = new RegExp(
    `^([ \\t]*(?:${escaped}|${escapeRegExp(path.at(-1)!)})[ \\t]*=[ \\t]*)\\[.*\\]([ \\t]*(?:#.*)?)$`,
    'gm',
  );
  if (path.length > 1) {
    for (const match of previous.matchAll(assignment)) {
      // A nested array asks the TOML writer for inline tables rather than [[table]] headers.
      const wrapper = stringify({ list: [remaining] });
      const inline = wrapper
        .slice(wrapper.indexOf('[') + 1, wrapper.lastIndexOf(']'))
        .trim();
      const next =
        previous.slice(0, match.index) +
        match[1] +
        inline +
        match[2] +
        previous.slice(match.index + match[0].length);
      if (
        isDeepStrictEqual(
          parseToml(next),
          replaceAtPath(config, path, remaining),
        )
      )
        return next;
    }
  }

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
    const parsed = atPath(parseToml(group.join('\n')), path);
    const own =
      Array.isArray(parsed) && isJsonObject(parsed[0])
        ? parsed[0].name
        : undefined;
    return own === name || (typeof own === 'string' && stale.has(own));
  };
  const kept = groups
    .flatMap((group, index) =>
      index === 0 || !ours(group)
        ? group
        : entry
          ? []
          : group.filter((line) => /^\s*#/.test(line)),
    )
    .join('\n');
  // The element as its own array table, subtables (`[<key>.auth]`) included.
  const next = entry
    ? (kept.trimEnd() ? kept.trimEnd() + '\n\n' : '') +
      stringify(replaceAtPath({}, path, [{ name, ...entry }]))
    : kept;
  const parsed = parseToml(next);
  // The last element can leave an explicitly declared parent table behind.
  const expected = replaceAtPath(
    config,
    path,
    remaining.length ? remaining : undefined,
  );
  const parent = path.slice(0, -1);
  if (
    !remaining.length &&
    parent.length &&
    atPath(expected, parent) === undefined &&
    isDeepStrictEqual(atPath(parsed, parent), {})
  ) {
    if (isDeepStrictEqual(parsed, replaceAtPath(expected, parent, {})))
      return next;
  }
  if (!isDeepStrictEqual(parsed, expected))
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
  entry: Record<string, unknown> | undefined,
  name: string,
  stale: ReadonlySet<string> = new Set(),
): string {
  const document = parseDocument(previous?.trim() ? previous : '{}');
  if (document.errors.length > 0)
    throw new Error('INVALID_CLIENT_CONFIGURATION');
  if (entry) document.setIn([...path, name], document.createNode(entry));
  else document.deleteIn([...path, name]);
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

function editClientEntry(
  definition: ClientDefinition,
  previous: string | undefined,
  { config, path }: Pick<ReturnType<typeof readServers>, 'config' | 'path'>,
  name: string,
  entry: Record<string, unknown> | undefined,
  stale?: ReadonlySet<string>,
): string {
  if (definition.namedList) {
    const list = serverList(config, path);
    if (definition.format === 'toml')
      return updateServerList(previous ?? '', path, list, entry, name, stale);
    return updateNamedList(
      definition.format,
      previous,
      config,
      path,
      list,
      entry,
      name,
      stale,
    );
  }
  switch (definition.format) {
    case 'toml':
      return updateServerTables(previous ?? '', path[0]!, entry, name, stale);
    case 'yaml':
      return updateYaml(previous, config, path, entry, name, stale);
    case 'json':
      return updateJson(
        previous,
        config,
        path,
        entry,
        name,
        entry && definition.required,
        stale,
      );
  }
}

const lockClientFile = (path: string) =>
  lock(path, {
    realpath: false,
    retries: { retries: 30, minTimeout: 50, maxTimeout: 100 },
  });

/** Remove only this installation's entry, including one pointing to an older relay address. */
export async function disconnectLocalClient(
  entry: McpServerEntry,
  connectionPath: string,
  client: McpSetupClient,
): Promise<void> {
  const definition = clientDefinitions().find(
    (candidate) => candidate.client === client,
  );
  if (!definition) throw new Error('MCP_CLIENT_UNKNOWN');
  const path = await realpath(definition.path).catch(() => definition.path);
  if ((await readOptional(path)) === undefined) return;
  const release = await lockClientFile(path);
  try {
    const previous = await readOptional(path);
    const settings = await clientSettings(definition, previous);
    const { status } = assessServerEntry(
      settings,
      entry.name,
      connectionPath,
      storedEntry(definition, entry),
    );
    if (status === 'absent') return;
    if (status === 'conflict')
      throw new Error('MCP_CLIENT_CONFIGURATION_CONFLICT');
    const next = editClientEntry(
      definition,
      previous,
      settings,
      entry.name,
      undefined,
    );
    await replaceFile(path, previous, next);
  } finally {
    await release();
  }
}

/** Where a Mac keeps its apps. */
export function applicationDirectories(): readonly string[] {
  return process.platform === 'darwin'
    ? ['/Applications', join(homedir(), 'Applications')]
    : [];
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

// Reuse the automatic writer with a blank document. Only the server key path may
// depend on existing settings. No existing values, comments or secrets cross the bridge.
function manualConfiguration(
  definition: ClientDefinition,
  entry: McpServerEntry,
  path: readonly string[],
): McpClientStatus['manual'] {
  if (definition.ambiguous) return undefined;
  try {
    const text = editClientEntry(
      definition,
      undefined,
      { config: {}, path },
      entry.name,
      storedEntry(definition, entry),
    );
    const home = homedir() + '/';
    return {
      path: definition.path.startsWith(home)
        ? '~/' + definition.path.slice(home.length)
        : definition.path,
      text: text.trimEnd(),
    };
  } catch {
    // An unavailable example must not change the result of inspection.
    return undefined;
  }
}

/**
 * Whether each known client is on this computer, what its configuration holds for Crystal, and which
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
      const settings = await clientSettings(
        definition,
        await readOptional(definition.path),
      );
      const { status } = assessServerEntry(
        settings,
        entry.name,
        connectionPath,
        storedEntry(definition, entry),
      );
      results.push({
        client,
        installed: true,
        status,
        via,
        ...(status === 'configured'
          ? {}
          : { manual: manualConfiguration(definition, entry, settings.path) }),
      });
    } catch {
      results.push({
        client,
        installed: true,
        status: 'failed',
        via,
        manual: manualConfiguration(definition, entry, definition.servers({})),
      });
    }
  }
  return results;
}

/**
 * Write this installation's entry into client configurations. With a list, into exactly those
 * clients (the user chose them). With `existing`, only where this installation's entry already
 * is but reaches Crystal another way (an older build's stdio bridge, a moved port), keeping an
 * entry working is not adding one, so this runs on every start whatever the user chose. A name
 * held by anything that is not this installation's Crystal is never overwritten, and other
 * servers and settings are kept.
 */
export async function configureLocalClients(
  entry: McpServerEntry,
  connectionPath: string,
  clients: readonly McpSetupClient[] | 'existing',
  places?: SearchPlaces,
): Promise<McpClientConfiguration[]> {
  return writeClientEntries({ entry, clients }, connectionPath, places);
}

/** A port change only carries an address. A worker cannot publish its temporary executable. */
export function followLocalClientAddresses(
  { name, url }: McpAddress,
  connectionPath: string,
) {
  return writeClientEntries(
    { entry: { name, url }, clients: 'addresses' },
    connectionPath,
  );
}

async function writeClientEntries(
  {
    entry,
    clients,
  }:
    | { entry: McpServerEntry; clients: readonly McpSetupClient[] | 'existing' }
    | { entry: McpAddress; clients: 'addresses' },
  connectionPath: string,
  places?: SearchPlaces,
): Promise<McpClientConfiguration[]> {
  const repairOnly = clients === 'existing' || clients === 'addresses';
  const results: McpClientConfiguration[] = [];
  const definitions = clientDefinitions();
  // Chosen clients answer in the order they were asked for.
  const selected = repairOnly
    ? definitions
    : clients.flatMap((client) =>
        definitions.filter((definition) => definition.client === client),
      );
  const around = repairOnly
    ? undefined
    : await lookAround(places ?? searchPlaces());
  for (const definition of selected) {
    const { client } = definition;
    const fresh =
      clients === 'addresses'
        ? definition.stored === 'stdio'
          ? undefined
          : definition.stored(entry)
        : storedEntry(definition, entry);
    if (!fresh) continue;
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
          held = Object.hasOwn(
            readServers(definition, text).servers,
            entry.name,
          );
        } catch {
          held = false;
        }
        if (!held) continue;
      } else if (!(await installed(definition, around!))) {
        results.push({ client, status: 'not-installed' });
        continue;
      }
      await mkdir(dirname(path), { recursive: true, mode: 0o700 });
      release = await lockClientFile(path);
      const previous = await readOptional(path);
      const settings = await clientSettings(definition, previous);
      const assessment = assessServerEntry(
        settings,
        entry.name,
        connectionPath,
        fresh,
      );
      if (repairOnly && !('current' in assessment)) continue;
      if (assessment.status === 'conflict') {
        results.push({ client, status: 'conflict' });
        continue;
      }
      // A relay move leaves command entries alone, including legacy bridges.
      if (
        clients === 'addresses' &&
        'current' in assessment &&
        !sameKind(assessment.current, fresh)
      )
        continue;
      const stale =
        clients === 'addresses'
          ? new Set<string>()
          : await staleRegistrations(settings, entry.name);
      if (repairOnly && assessment.status === 'configured' && stale.size === 0)
        continue;
      // Crystal's own entry keeps whatever the user set on it (disabled, timeouts, headers);
      // only how it reaches Crystal changes. An entry of another kind (an older stdio bridge
      // becoming an address) is written anew.
      const stored =
        'current' in assessment
          ? withAddress(assessment.current, fresh)
          : fresh;
      const next = editClientEntry(
        definition,
        previous,
        settings,
        entry.name,
        stored,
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
