import { randomBytes, randomUUID } from 'node:crypto';
import {
  access,
  chmod,
  mkdir,
  readFile,
  rename,
  rm,
  writeFile,
} from 'node:fs/promises';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { parse, stringify } from 'smol-toml';
import { lock } from 'proper-lockfile';
import { isJsonObject } from '@repo/api-contracts/mcp-host/relay';

export interface ClientConfigurationResult {
  client: 'codex' | 'claude-code' | 'cursor';
  status: 'configured' | 'not-installed' | 'conflict' | 'failed';
}

async function readOptional(path: string): Promise<string | undefined> {
  try {
    return await readFile(path, 'utf8');
  } catch (error) {
    if (isJsonObject(error) && error.code === 'ENOENT') return undefined;
    throw error;
  }
}

async function replaceFile(
  path: string,
  previous: string | undefined,
  content: string,
) {
  if (previous === content) return;
  await mkdir(dirname(path), { recursive: true, mode: 0o700 });
  const temporary = path + '.' + randomUUID() + '.tmp';
  try {
    await writeFile(temporary, content, { flag: 'wx', mode: 0o600 });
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
  const token = (await readFile(path, 'utf8')).trim();
  if (!/^[\w-]{43}$/.test(token))
    throw new Error('MCP_CLIENT_CREDENTIAL_INVALID');
  return token;
}

function managedEntry(entry: unknown, connectionPath: string): boolean {
  if (entry === undefined) return true;
  return (
    isJsonObject(entry) &&
    typeof entry.command === 'string' &&
    Array.isArray(entry.args) &&
    typeof entry.args[0] === 'string' &&
    entry.args[0].endsWith('/mcp.mjs') &&
    entry.args[1] === '--stdio' &&
    entry.args[2] === '--connection' &&
    entry.args[3] === connectionPath
  );
}

/** Migrate only this installation's old production/slot registration names. */
function removeLegacyDevEntries(
  servers: Record<string, unknown>,
  name: string,
  connectionPath: string,
): Set<string> {
  const removed = new Set<string>();
  if (name === 'crystal') return removed;
  for (const key of Object.keys(servers)) {
    if (
      key !== name &&
      (key === 'crystal' || /^crystal-dev-s\d+$/.test(key)) &&
      managedEntry(servers[key], connectionPath)
    ) {
      delete servers[key];
      removed.add(key);
    }
  }
  return removed;
}

function updateCodex(
  previous: string,
  entry: { command: string; args: string[] },
  name: string,
  connectionPath: string,
): string | undefined {
  const config = parse(previous);
  const candidate: unknown = config.mcp_servers;
  if (candidate !== undefined && !isJsonObject(candidate))
    throw new Error('INVALID_CLIENT_CONFIGURATION');
  const servers = { ...(isJsonObject(candidate) ? candidate : {}) };
  if (!managedEntry(servers[name], connectionPath)) return undefined;
  const removedLegacy = removeLegacyDevEntries(servers, name, connectionPath);
  if (!removedLegacy.size && isDeepStrictEqual(servers[name], entry))
    return previous;
  // Keep other settings and comments verbatim. Validate the edited document
  // semantically before writing; unsupported inline/table spellings stay intact.
  let skip = false;
  const kept = previous
    .split(/\r?\n/)
    .filter((line) => {
      if (/^\s*\[/.test(line)) {
        const match =
          /^\s*\[\s*mcp_servers\.(?:"([^"\n]+)"|'([^'\n]+)'|([\w-]+))(?=\.|\s*\])/.exec(
            line,
          );
        const key = match?.[1] ?? match?.[2] ?? match?.[3];
        skip = key === name || removedLegacy.has(key ?? '');
      }
      return !skip;
    })
    .join('\n');
  const next =
    kept.trimEnd() + '\n\n' + stringify({ mcp_servers: { [name]: entry } });
  const parsed = parse(next);
  const expected = { ...config, mcp_servers: { ...servers, [name]: entry } };
  if (!isDeepStrictEqual(parsed, expected))
    throw new Error('INVALID_CLIENT_CONFIGURATION');
  return next;
}

export async function configureLocalClients(
  entrypoint: string,
  connectionPath: string,
  name: string,
): Promise<ClientConfigurationResult[]> {
  if (!/^crystal(?:-[a-z0-9-]+)?$/.test(name))
    throw new Error('MCP_CLIENT_NAME_INVALID');
  const home = homedir();
  const entry = {
    command: process.execPath,
    args: [entrypoint, '--stdio', '--connection', connectionPath],
  };
  const codexDirectory = process.env.CODEX_HOME ?? join(home, '.codex');
  const claudePath = process.env.CLAUDE_CONFIG_DIR
    ? join(process.env.CLAUDE_CONFIG_DIR, '.claude.json')
    : join(home, '.claude.json');
  const definitions = [
    {
      client: 'codex' as const,
      marker: codexDirectory,
      path: join(codexDirectory, 'config.toml'),
      toml: true,
    },
    {
      client: 'claude-code' as const,
      marker: claudePath,
      path: claudePath,
      toml: false,
    },
    {
      client: 'cursor' as const,
      marker: join(home, '.cursor'),
      path: join(home, '.cursor/mcp.json'),
      toml: false,
    },
  ];
  const results: ClientConfigurationResult[] = [];
  for (const definition of definitions) {
    const { client, path } = definition;
    try {
      await access(definition.marker);
    } catch (error) {
      results.push({
        client,
        status:
          isJsonObject(error) && error.code === 'ENOENT'
            ? 'not-installed'
            : 'failed',
      });
      continue;
    }
    let release: (() => Promise<void>) | undefined;
    try {
      await mkdir(dirname(path), { recursive: true, mode: 0o700 });
      release = await lock(path, {
        realpath: false,
        retries: { retries: 30, minTimeout: 50, maxTimeout: 100 },
      });
      const previous = await readOptional(path);
      let next: string | undefined;
      if (definition.toml)
        next = updateCodex(previous ?? '', entry, name, connectionPath);
      else {
        const config: unknown = JSON.parse(previous ?? '{}');
        if (
          !isJsonObject(config) ||
          (config.mcpServers !== undefined && !isJsonObject(config.mcpServers))
        )
          throw new Error('INVALID_CLIENT_CONFIGURATION');
        const servers = {
          ...(isJsonObject(config.mcpServers) ? config.mcpServers : {}),
        };
        if (managedEntry(servers[name], connectionPath)) {
          removeLegacyDevEntries(servers, name, connectionPath);
          config.mcpServers = {
            ...servers,
            [name]: {
              type: 'stdio',
              ...entry,
            },
          };
          next = JSON.stringify(config, null, 2) + '\n';
        }
      }
      if (next === undefined) results.push({ client, status: 'conflict' });
      else {
        await replaceFile(path, previous, next);
        await chmod(path, 0o600);
        results.push({ client, status: 'configured' });
      }
    } catch {
      results.push({ client, status: 'failed' });
    } finally {
      await release?.();
    }
  }
  return results;
}
