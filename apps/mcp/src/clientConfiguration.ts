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

function managedEntry(entry: unknown): boolean {
  if (entry === undefined) return true;
  if (!isJsonObject(entry)) return false;
  if (typeof entry.command === 'string' && Array.isArray(entry.args))
    return (
      typeof entry.args[0] === 'string' &&
      entry.args[0].endsWith('/mcp.mjs') &&
      entry.args[1] === '--stdio' &&
      entry.args[2] === '--connection'
    );
  if (typeof entry.url !== 'string') return false;
  try {
    const url = new URL(entry.url);
    return (
      url.protocol === 'http:' &&
      url.hostname === '127.0.0.1' &&
      url.pathname === '/mcp'
    );
  } catch {
    return false;
  }
}

function updateCodex(
  previous: string,
  entry: { command: string; args: string[] },
): string | undefined {
  const config = parse(previous);
  const candidate: unknown = config.mcp_servers;
  if (candidate !== undefined && !isJsonObject(candidate))
    throw new Error('INVALID_CLIENT_CONFIGURATION');
  const servers = isJsonObject(candidate) ? candidate : {};
  if (!managedEntry(servers?.crystal)) return undefined;
  if (isDeepStrictEqual(servers?.crystal, entry)) return previous;
  // Keep other settings and comments verbatim. Validate the edited document
  // semantically before writing; unsupported inline/table spellings stay intact.
  let skip = false;
  const kept = previous
    .split(/\r?\n/)
    .filter((line) => {
      if (/^\s*\[/.test(line)) {
        skip =
          /^\s*\[\s*mcp_servers\.(?:crystal|"crystal"|'crystal')(?:\.|\s*\])/.test(
            line,
          );
      }
      return !skip;
    })
    .join('\n');
  const next =
    kept.trimEnd() + '\n\n' + stringify({ mcp_servers: { crystal: entry } });
  const parsed = parse(next);
  const expected = { ...config, mcp_servers: { ...servers, crystal: entry } };
  if (!isDeepStrictEqual(parsed, expected))
    throw new Error('INVALID_CLIENT_CONFIGURATION');
  return next;
}

export async function configureLocalClients(
  entrypoint: string,
  connectionPath: string,
): Promise<ClientConfigurationResult[]> {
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
    try {
      const previous = await readOptional(path);
      let next: string | undefined;
      if (definition.toml) next = updateCodex(previous ?? '', entry);
      else {
        const config: unknown = JSON.parse(previous ?? '{}');
        if (
          !isJsonObject(config) ||
          (config.mcpServers !== undefined && !isJsonObject(config.mcpServers))
        )
          throw new Error('INVALID_CLIENT_CONFIGURATION');
        const servers = isJsonObject(config.mcpServers)
          ? config.mcpServers
          : {};
        if (managedEntry(servers.crystal)) {
          config.mcpServers = {
            ...servers,
            crystal: {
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
    }
  }
  return results;
}
