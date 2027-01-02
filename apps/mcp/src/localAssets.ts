import { constants } from 'node:fs';
import {
  open,
  readdir,
  realpath,
  stat,
  type FileHandle,
} from 'node:fs/promises';
import { homedir } from 'node:os';
import { basename, extname, isAbsolute, join, relative } from 'node:path';
import {
  isJsonObject,
  McpToolError,
  type JsonObject,
} from '@repo/api-contracts/mcp-host/relay';
import {
  LOCAL_ASSET_EXTENSIONS,
  LOCAL_ASSET_LIMITS,
  LOCAL_ASSET_UNREAD_FIELD,
  type LocalAssetFile,
  type LocalAssetMediaType,
} from '@repo/api-contracts/mcp-host/local-assets';

/**
 * Where a connection may read files from: the directories the agent's client
 * declared as its own (MCP roots), or what the connection's owner grants.
 */
export interface LocalAssetPolicy {
  /** Absolute directories; a file is read only when it lies inside one of them. */
  roots(signal: AbortSignal): Promise<readonly string[]>;
  /** Reads a URL; `fetch` unless a test supplies another. */
  readonly fetch?: typeof fetch;
}

/** The user's home directory: what a connection reads when its client declares no roots. */
export const homeDirectoryRoots = async (): Promise<readonly string[]> => [
  homedir(),
];

/**
 * Names that look like they hold secrets or private state. A folder never
 * hands these over; a file is read only when the agent names it itself (and
 * even then only when its bytes are an image, an SVG or a font).
 */
const SECRET_LOOKING =
  /^\.|(^|[._-])(env|secrets?|credentials?|passwords?|private|id_rsa|id_ed25519|id_ecdsa|keychain|token)([._-]|$)|\.(pem|key|p12|pfx|kdbx|keystore|jks|asc|gpg)$/i;

const ascii = (bytes: Uint8Array, at: number, text: string) =>
  bytes.length >= at + text.length &&
  [...text].every((char, i) => bytes[at + i] === char.charCodeAt(0));

/** What the bytes are, read from their own signature, never from a name. */
export function sniffAssetType(bytes: Uint8Array): LocalAssetMediaType | null {
  if (bytes[0] === 0x89 && ascii(bytes, 1, 'PNG')) return 'image/png';
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff)
    return 'image/jpeg';
  if (ascii(bytes, 0, 'GIF87a') || ascii(bytes, 0, 'GIF89a'))
    return 'image/gif';
  if (ascii(bytes, 0, 'RIFF') && ascii(bytes, 8, 'WEBP')) return 'image/webp';
  if (
    ascii(bytes, 4, 'ftyp') &&
    (ascii(bytes, 8, 'avif') || ascii(bytes, 8, 'avis'))
  )
    return 'image/avif';
  if (ascii(bytes, 0, 'wOF2')) return 'font/woff2';
  if (ascii(bytes, 0, 'wOFF')) return 'font/woff';
  if (ascii(bytes, 0, 'OTTO')) return 'font/otf';
  if (
    (bytes[0] === 0 && bytes[1] === 1 && bytes[2] === 0 && bytes[3] === 0) ||
    ascii(bytes, 0, 'true')
  )
    return 'font/ttf';
  // An SVG is text whose first element is <svg> (after a prolog, comments or a doctype).
  const head = new TextDecoder('utf-8', { fatal: false })
    .decode(bytes.subarray(0, 4096))
    .replace(/^\uFEFF/, '');
  const prolog =
    /^\s*(?:<\?xml[^>]*\?>\s*|<!--(?:[^-]|-(?!->))*-->\s*|<!DOCTYPE[^>]*>\s*)*<svg[\s>]/i;
  if (prolog.test(head)) return 'image/svg+xml';
  return null;
}

const family = (type: LocalAssetMediaType) =>
  type === 'image/svg+xml'
    ? 'svg'
    : type.startsWith('font/')
      ? 'font'
      : 'raster';

const missing = (path: string, what: string) =>
  `No ${what} at ${path}. Check the path (list its folder to find the name), then send this op again.`;

/**
 * The folder rule is a safety boundary, kept as it is: the message says what
 * the agent can do within it.
 */
const outsideRoots = (path: string, roots: readonly string[]) =>
  roots.length
    ? `${path} is outside the folders this agent may read (${roots.join(', ')}). Write or copy the file into one of them and give that path, or give a url.`
    : `${path} cannot be read: this agent's app shares no folder with Crystal. Give a url instead.`;

const systemCode = (error: unknown): string | undefined => {
  const code = (error as { code?: unknown } | null | undefined)?.code;
  return typeof code === 'string' ? code : undefined;
};
/** Permissions, or a privacy setting that keeps this app out of a folder. */
const accessRefused = (error: unknown) =>
  systemCode(error) === 'EACCES' || systemCode(error) === 'EPERM';

/**
 * A `catch` for a step that opens or reads `path`: the system's refusal as a
 * reason the agent can act on, by the file's name alone (the system's own
 * message holds its full path). Anything else is a fault here and stays one.
 */
const unreadable =
  (path: string) =>
  (error: unknown): never => {
    const code = systemCode(error);
    if (error instanceof McpToolError || code === undefined) throw error;
    const name = basename(path);
    if (accessRefused(error))
      throw new McpToolError(
        `${name} cannot be read: the system refused access to it. Copy it to a folder Crystal may read and give that path.`,
      );
    throw new McpToolError(
      code === 'ENOENT'
        ? `${name} was moved or deleted before it could be read.`
        : `${name} could not be read (${code}).`,
    );
  };

/** `path` after following its links; what is not there is refused as `missing`. */
const resolved = (path: string, what: string): Promise<string> =>
  realpath(path).catch((error: unknown) => {
    if (accessRefused(error)) return unreadable(path)(error);
    throw new McpToolError(missing(path, what));
  });

/** Whether `path` lies in `root` (both real paths). */
const inside = (root: string, path: string) => {
  const rel = relative(root, path);
  return rel === '' || (!rel.startsWith('..') && !isAbsolute(rel));
};

async function realRoots(
  policy: LocalAssetPolicy,
  signal: AbortSignal,
): Promise<string[]> {
  const roots: string[] = [];
  for (const root of await policy.roots(signal)) {
    if (!isAbsolute(root)) continue;
    const real = await realpath(root).catch(() => null);
    if (real) roots.push(real);
  }
  return roots;
}

/**
 * Opens without blocking: a plain open of a named pipe waits for a writer,
 * which no abort ends. A pipe never answers that the open would block. A
 * regular file does while another process holds a lease on it, and a plain
 * open waits for the system to take the lease back.
 */
function openToRead(path: string): Promise<FileHandle> {
  // Windows has no such flag, and no named pipe in its file system.
  const nonBlocking = constants.O_NONBLOCK ?? 0;
  return open(path, constants.O_RDONLY | nonBlocking).catch(
    (error: unknown) => {
      if (systemCode(error) !== 'EAGAIN') throw error;
      return open(path, constants.O_RDONLY);
    },
  );
}

/**
 * Reads at most `limit` bytes of a regular file; refuses one that grew past it
 * meanwhile. What it is, is asked of the opened file, so it cannot be swapped
 * in between.
 */
async function readBounded(path: string, limit: number): Promise<Uint8Array> {
  const file = await openToRead(path);
  try {
    const info = await file.stat();
    if (!info.isFile())
      throw new McpToolError(`${basename(path)} is not a file.`);
    if (info.size > limit)
      throw new McpToolError(
        `${basename(path)} is ${info.size} bytes, over the ${limit} one asset may be.`,
      );
    const bytes = new Uint8Array(info.size);
    let offset = 0;
    while (offset < bytes.length) {
      const { bytesRead } = await file.read(
        bytes,
        offset,
        bytes.length - offset,
        offset,
      );
      if (bytesRead === 0) break;
      offset += bytesRead;
    }
    return bytes.subarray(0, offset);
  } finally {
    await file.close();
  }
}

/** Bytes of the edit call so far, as it will travel: JSON with each file's base64. */
type Budget = { bytes: number };

const MiB = (bytes: number) => `${(bytes / (1024 * 1024)).toFixed(1)} MiB`;
const encodedSize = (file: LocalAssetFile) =>
  Buffer.byteLength(JSON.stringify(file));

function charge(budget: Budget, file: LocalAssetFile) {
  const size = encodedSize(file);
  const left = LOCAL_ASSET_LIMITS.maxCallBytes - budget.bytes;
  if (size > left)
    throw new McpToolError(
      `Split this import across several edits: one edit carries at most ${MiB(LOCAL_ASSET_LIMITS.maxCallBytes)} of files (as sent), this one has ${MiB(Math.max(0, left))} left, and ${file.name} needs ${MiB(size)}. Bring the remaining files in another edit, naming them or a smaller folder.`,
    );
  budget.bytes += size;
  return file;
}

function asFile(
  name: string,
  bytes: Uint8Array,
  type: LocalAssetMediaType,
  source: LocalAssetFile['source'],
): LocalAssetFile {
  return {
    name: name.slice(0, 255),
    mediaType: type,
    data: Buffer.from(bytes).toString('base64'),
    source,
  };
}

/**
 * One named file: inside a root, an image, SVG or font by its extension, and
 * by its bytes too (a raster's exact format is what its bytes say).
 */
async function readNamedFile(
  path: string,
  roots: readonly string[],
  budget: Budget,
): Promise<LocalAssetFile> {
  const real = await resolved(path, 'file');
  if (!roots.some((root) => inside(root, real)))
    throw new McpToolError(outsideRoots(path, roots));
  const declared = LOCAL_ASSET_EXTENSIONS[extname(real).toLowerCase()];
  if (!declared)
    throw new McpToolError(
      `${basename(path)} is not an image, SVG or font file (png, jpg, gif, webp, avif, svg, ttf, otf, woff, woff2).`,
    );
  const bytes = await readBounded(real, LOCAL_ASSET_LIMITS.maxFileBytes).catch(
    unreadable(path),
  );
  const actual = sniffAssetType(bytes);
  if (!actual || family(actual) !== family(declared))
    throw new McpToolError(
      `${basename(path)} does not hold what its name says (${declared}).`,
    );
  return charge(
    budget,
    asFile(basename(path), bytes, actual, { kind: 'path', value: path }),
  );
}

/** Every image, SVG and font directly in a folder, by name; hidden and secret-looking entries are left out. */
async function readFolder(
  path: string,
  roots: readonly string[],
  budget: Budget,
): Promise<LocalAssetFile[]> {
  const listed = await readdir(path, { withFileTypes: true }).catch(
    unreadable(path),
  );
  const entries = listed
    .filter(
      (entry) =>
        (entry.isFile() || entry.isSymbolicLink()) &&
        !SECRET_LOOKING.test(entry.name) &&
        LOCAL_ASSET_EXTENSIONS[extname(entry.name).toLowerCase()] !== undefined,
    )
    .map((entry) => entry.name)
    .sort();
  if (!entries.length)
    throw new McpToolError(
      `${path} holds no image, SVG or font files to bring in.`,
    );
  const files: LocalAssetFile[] = [];
  for (const name of entries)
    files.push(await readNamedFile(join(path, name), roots, budget));
  return files;
}

async function readPath(
  path: string,
  policy: LocalAssetPolicy,
  budget: Budget,
  signal: AbortSignal,
): Promise<LocalAssetFile[]> {
  if (!isAbsolute(path))
    throw new McpToolError(`path must be absolute; got ${path}.`);
  const roots = await realRoots(policy, signal);
  signal.throwIfAborted();
  const real = await resolved(path, 'file or folder');
  if (!roots.some((root) => inside(root, real)))
    throw new McpToolError(outsideRoots(path, roots));
  const info = await stat(real).catch(unreadable(path));
  if (info.isDirectory()) return readFolder(real, roots, budget);
  return [await readNamedFile(path, roots, budget)];
}

/** The file name a url ends in, decoded; as written when a `%` in it encodes nothing. */
function urlFileName(url: URL): string {
  const segment = url.pathname.split('/').filter(Boolean).pop() ?? '';
  try {
    return decodeURIComponent(segment);
  } catch {
    return segment;
  }
}

async function readUrl(
  url: string,
  policy: LocalAssetPolicy,
  budget: Budget,
  signal: AbortSignal,
): Promise<LocalAssetFile[]> {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    throw new McpToolError(`${url} is not a URL.`);
  }
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:')
    throw new McpToolError('url must be http or https.');
  const failed = (): never => {
    // The caller's own abort is not a failed download; the time limit below is.
    signal.throwIfAborted();
    throw new McpToolError(`Could not download ${url}.`);
  };
  const response = await (policy.fetch ?? fetch)(parsed, {
    signal: AbortSignal.any([signal, AbortSignal.timeout(20_000)]),
    redirect: 'follow',
  }).catch(failed);
  if (!response.ok || !response.body) {
    await response.body?.cancel().catch(() => undefined);
    throw new McpToolError(`${url} answered ${response.status}.`);
  }
  const chunks: Uint8Array[] = [];
  let size = 0;
  const reader = response.body.getReader();
  for (;;) {
    const { done, value } = await reader.read().catch(failed);
    if (done) break;
    size += value.byteLength;
    if (size > LOCAL_ASSET_LIMITS.maxFileBytes) {
      await reader.cancel().catch(() => undefined);
      throw new McpToolError(
        `${url} is over the ${LOCAL_ASSET_LIMITS.maxFileBytes} bytes one asset may be.`,
      );
    }
    chunks.push(value);
  }
  const bytes = new Uint8Array(Buffer.concat(chunks));
  const type = sniffAssetType(bytes);
  if (!type)
    throw new McpToolError(`${url} is not an image, SVG or font file.`);
  const name = urlFileName(parsed);
  return [
    charge(
      budget,
      asFile(name || parsed.hostname, bytes, type, { kind: 'url', value: url }),
    ),
  ];
}

/**
 * An `edit` call with every `asset` op's `path` or `url` read into its
 * `files`, so the design tools (which may run on a server) get the bytes
 * rather than a location they cannot reach. Any other call, and an op that
 * already carries files, passes through as it is.
 *
 * An op that cannot be read (no such file, one the system refuses to open,
 * outside the roots, not an asset, a failed download, past the call's budget)
 * refuses the whole call, unless
 * `unreadOps` says the tools take {@link LOCAL_ASSET_UNREAD_FIELD}: the op then
 * carries why instead of `files`, and the tools skip that op alone.
 */
export async function readLocalAssets(
  name: string,
  input: JsonObject,
  policy: LocalAssetPolicy,
  signal: AbortSignal,
  options: Readonly<{ unreadOps?: boolean }> = {},
): Promise<JsonObject> {
  if (name !== 'edit' || !Array.isArray(input.ops)) return input;
  const wanted = input.ops.some(
    (op) =>
      isJsonObject(op) &&
      op.op === 'asset' &&
      op.files === undefined &&
      (typeof op.path === 'string' || typeof op.url === 'string'),
  );
  if (!wanted) return input;
  const budget: Budget = { bytes: Buffer.byteLength(JSON.stringify(input)) };
  const ops = [];
  for (const op of input.ops) {
    if (
      !isJsonObject(op) ||
      op.op !== 'asset' ||
      op.files !== undefined ||
      (typeof op.path !== 'string') === (typeof op.url !== 'string')
    ) {
      ops.push(op);
      continue;
    }
    signal.throwIfAborted();
    const charged = budget.bytes;
    try {
      const files =
        typeof op.path === 'string'
          ? await readPath(op.path, policy, budget, signal)
          : await readUrl(op.url as string, policy, budget, signal);
      ops.push({ ...op, files: files as unknown as JsonObject[] });
    } catch (error) {
      if (!options.unreadOps || !(error instanceof McpToolError)) throw error;
      signal.throwIfAborted();
      // A folder read part-way charged files the call no longer carries.
      budget.bytes = charged;
      ops.push({
        ...op,
        [LOCAL_ASSET_UNREAD_FIELD]: error.message.slice(0, 2000),
      });
    }
  }
  return { ...input, ops };
}

/**
 * Whether a tool catalog's `edit` takes an asset op that could not be read
 * (its schema declares {@link LOCAL_ASSET_UNREAD_FIELD} on that op), so one
 * unreadable file skips its op rather than refusing the whole call.
 */
export function editTakesUnreadAssets(
  tools: readonly { name: string; inputSchema: unknown }[],
): boolean {
  const edit = tools.find((tool) => tool.name === 'edit');
  if (!edit) return false;
  const declares = (schema: unknown, depth: number): boolean => {
    if (typeof schema !== 'object' || schema === null || depth > 8)
      return false;
    const node = schema as Record<string, unknown>;
    const properties = node.properties as Record<string, unknown> | undefined;
    const op = properties?.op as Record<string, unknown> | undefined;
    if (
      op &&
      (op.const === 'asset' ||
        (Array.isArray(op.enum) &&
          op.enum.length === 1 &&
          op.enum[0] === 'asset'))
    )
      return properties![LOCAL_ASSET_UNREAD_FIELD] !== undefined;
    return Object.values(node).some((value) =>
      Array.isArray(value)
        ? value.some((item) => declares(item, depth + 1))
        : declares(value, depth + 1),
    );
  };
  return declares(edit.inputSchema, 0);
}
