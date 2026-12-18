import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { dirname, join } from 'node:path';
import {
  ListToolsResultSchema,
  type Tool,
} from '@modelcontextprotocol/sdk/types.js';
import { isJsonObject } from '@repo/api-contracts/mcp-host/relay';
import { CRYSTAL_MCP_SERVER_NAME_PATTERN } from '@repo/shared/crystal-mcp-server-name';

export interface LocalConfiguration {
  apiOrigin: string;
  origin: string;
  hostOrigins: string[];
  applicationPath?: string;
  /** The name agent apps know this installation by; absent for a run that configures none. */
  clientName?: string;
}
export interface ToolCatalog {
  tools: Tool[];
  instructions: string;
}

/** What discovery answers before an editor has ever described its tools. */
export const EDITOR_CLOSED_CATALOG: ToolCatalog = {
  tools: [],
  instructions:
    'Crystal is not open. Open Crystal and sign in, then reload this MCP server to see its tools.',
};

/**
 * Discovery while no editor can answer it: the tools the last editor described, kept in the
 * installation's directory, else none. Discovery never needs an editor; a tool call does.
 */
export async function catalogWithoutEditor(
  directory: string | undefined,
): Promise<ToolCatalog> {
  return (
    (directory ? await readCatalog(directory) : undefined) ??
    EDITOR_CLOSED_CATALOG
  );
}

export async function writeCatalog(
  directory: string,
  catalog: ToolCatalog,
): Promise<void> {
  try {
    await writePrivateJson(join(directory, 'catalog.json'), catalog);
  } catch {
    process.stderr.write('Crystal MCP catalog cache unavailable.\n');
  }
}

export async function writePrivateJson(
  path: string,
  value: unknown,
): Promise<void> {
  await mkdir(dirname(path), { recursive: true, mode: 0o700 });
  const temporary = path + '.' + randomUUID() + '.tmp';
  try {
    await writeFile(temporary, JSON.stringify(value), {
      flag: 'wx',
      mode: 0o600,
    });
    await rename(temporary, path);
  } finally {
    await rm(temporary, { force: true });
  }
}

export async function readLocalConfiguration(
  path: string,
): Promise<LocalConfiguration> {
  const value: unknown = JSON.parse(await readFile(path, 'utf8'));
  if (
    !isJsonObject(value) ||
    typeof value.apiOrigin !== 'string' ||
    typeof value.origin !== 'string' ||
    !Array.isArray(value.hostOrigins) ||
    !value.hostOrigins.every((origin) => typeof origin === 'string') ||
    (value.applicationPath !== undefined &&
      typeof value.applicationPath !== 'string') ||
    (value.clientName !== undefined &&
      (typeof value.clientName !== 'string' ||
        !CRYSTAL_MCP_SERVER_NAME_PATTERN.test(value.clientName)))
  )
    throw new Error('MCP_CONNECTION_INVALID');
  const relay = new URL(value.origin);
  const api = new URL(value.apiOrigin);
  if (
    relay.protocol !== 'http:' ||
    relay.hostname !== '127.0.0.1' ||
    !relay.port ||
    value.origin !== relay.origin ||
    api.username ||
    api.password ||
    (api.protocol !== 'https:' &&
      !(
        api.protocol === 'http:' &&
        ['localhost', '127.0.0.1', '[::1]'].includes(api.hostname)
      ))
  )
    throw new Error('MCP_CONNECTION_INVALID');
  return {
    apiOrigin: value.apiOrigin,
    origin: value.origin,
    hostOrigins: value.hostOrigins,
    ...(typeof value.applicationPath === 'string'
      ? { applicationPath: value.applicationPath }
      : {}),
    ...(typeof value.clientName === 'string'
      ? { clientName: value.clientName }
      : {}),
  };
}

export async function readCatalog(
  directory: string,
): Promise<ToolCatalog | undefined> {
  try {
    const value: unknown = JSON.parse(
      await readFile(join(directory, 'catalog.json'), 'utf8'),
    );
    const parsed = ListToolsResultSchema.safeParse(value);
    if (
      !parsed.success ||
      !isJsonObject(value) ||
      typeof value.instructions !== 'string'
    )
      return undefined;
    return { tools: parsed.data.tools, instructions: value.instructions };
  } catch (error) {
    if (
      isJsonObject(error) &&
      (error.code === 'ENOENT' || error instanceof SyntaxError)
    )
      return undefined;
    throw error;
  }
}
