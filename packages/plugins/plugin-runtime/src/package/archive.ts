import { inflateSync } from 'fflate';

import { parsePluginManifest } from './manifest';
import {
  DEFAULT_PLUGIN_PACKAGE_LIMITS,
  type PluginPackageError,
  type PluginPackageLimits,
  type PluginPackageResult,
} from './types';

const LOCAL_SIGNATURE = 0x04034b50;
const CENTRAL_SIGNATURE = 0x02014b50;
const EOCD_SIGNATURE = 0x06054b50;
const DESCRIPTOR_SIGNATURE = 0x08074b50;
const UTF8_FLAG = 0x0800;
const DESCRIPTOR_FLAG = 0x0008;
const ENCRYPTED_FLAG = 0x0001;
const DEFLATE_OPTION_FLAGS = 0x0006;
const SUPPORTED_FLAGS = UTF8_FLAG | DESCRIPTOR_FLAG | DEFLATE_OPTION_FLAGS;
const ZIP64_SENTINEL = 0xffffffff;
const decoder = new TextDecoder('utf-8', { fatal: true });
const encoder = new TextEncoder();

interface CentralEntry {
  readonly name: string;
  readonly nameBytes: Uint8Array;
  readonly flags: number;
  readonly method: number;
  readonly crc: number;
  readonly compressedSize: number;
  readonly uncompressedSize: number;
  readonly localOffset: number;
  readonly externalAttributes: number;
  readonly madeByOs: number;
}

class ArchiveFailure extends Error {
  readonly packageError: PluginPackageError;

  constructor(packageError: PluginPackageError) {
    super(packageError.kind);
    this.packageError = packageError;
  }
}

class ImmutableFileMap implements ReadonlyMap<string, Uint8Array> {
  readonly #files: ReadonlyMap<string, Uint8Array>;

  constructor(files: ReadonlyMap<string, Uint8Array>) {
    this.#files = new Map(
      [...files].map(([path, bytes]) => [path, bytes.slice()]),
    );
    Object.freeze(this);
  }

  get size(): number {
    return this.#files.size;
  }

  get(path: string): Uint8Array | undefined {
    return this.#files.get(path)?.slice();
  }

  has(path: string): boolean {
    return this.#files.has(path);
  }

  forEach(
    callbackfn: (
      value: Uint8Array,
      key: string,
      map: ReadonlyMap<string, Uint8Array>,
    ) => void,
    thisArg?: unknown,
  ): void {
    for (const [path, bytes] of this.#files)
      callbackfn.call(thisArg, bytes.slice(), path, this);
  }

  *entries(): MapIterator<[string, Uint8Array]> {
    for (const [path, bytes] of this.#files) yield [path, bytes.slice()];
  }

  keys(): MapIterator<string> {
    return this.#files.keys();
  }

  *values(): MapIterator<Uint8Array> {
    for (const bytes of this.#files.values()) yield bytes.slice();
  }

  [Symbol.iterator](): MapIterator<[string, Uint8Array]> {
    return this.entries();
  }
}

function fail(error: PluginPackageError): never {
  throw new ArchiveFailure(error);
}

function ensureRange(bytes: Uint8Array, offset: number, length: number): void {
  if (
    !Number.isSafeInteger(offset) ||
    !Number.isSafeInteger(length) ||
    offset < 0 ||
    length < 0 ||
    offset + length > bytes.length
  ) {
    fail({ kind: 'MalformedArchive', detail: 'record exceeds archive bounds' });
  }
}

function u16(bytes: Uint8Array, offset: number): number {
  ensureRange(bytes, offset, 2);
  return bytes[offset]! | (bytes[offset + 1]! << 8);
}

function u32(bytes: Uint8Array, offset: number): number {
  ensureRange(bytes, offset, 4);
  return (
    (bytes[offset]! |
      (bytes[offset + 1]! << 8) |
      (bytes[offset + 2]! << 16) |
      (bytes[offset + 3]! << 24)) >>>
    0
  );
}

function findEocd(bytes: Uint8Array): number {
  const minimum = Math.max(0, bytes.length - 65_557);
  for (let offset = bytes.length - 22; offset >= minimum; offset -= 1) {
    if (
      u32(bytes, offset) === EOCD_SIGNATURE &&
      offset + 22 + u16(bytes, offset + 20) === bytes.length
    )
      return offset;
  }
  return fail({
    kind: 'MalformedArchive',
    detail: 'end-of-central-directory record not found',
  });
}

function decodeName(raw: Uint8Array): string {
  try {
    return decoder.decode(raw);
  } catch {
    return fail({
      kind: 'InvalidPath',
      reason: 'entry name is not valid UTF-8',
    });
  }
}

function rawKey(bytes: Uint8Array): string {
  let result = '';
  for (const byte of bytes) result += byte.toString(16).padStart(2, '0');
  return result;
}

function validatePath(name: string, limits: PluginPackageLimits): string {
  if (name === '/manifest.json') return name;
  if (
    name.length === 0 ||
    name.startsWith('/') ||
    name.startsWith('\\') ||
    name.includes('\\') ||
    name.includes('\0')
  ) {
    return fail({
      kind: 'InvalidPath',
      reason: 'entry paths must be relative POSIX paths',
      entry: name,
    });
  }
  const directory = name.endsWith('/');
  const candidate = directory ? name.slice(0, -1) : name;
  const segments = candidate.split('/');
  if (
    segments.some(
      (segment) => segment === '' || segment === '.' || segment === '..',
    )
  ) {
    return fail({
      kind: 'InvalidPath',
      reason: 'entry path is not normalized',
      entry: name,
    });
  }
  if (encoder.encode(name).length > limits.maxPathBytes) {
    return fail({ kind: 'LimitExceeded', limit: 'pathBytes', entry: name });
  }
  if (segments.length > limits.maxPathDepth) {
    return fail({ kind: 'LimitExceeded', limit: 'pathDepth', entry: name });
  }
  const normalized = segments.join('/').normalize('NFC');
  return directory ? `${normalized}/` : normalized;
}

function validateEntryType(entry: CentralEntry): void {
  if (entry.madeByOs !== 3) return;
  const mode = (entry.externalAttributes >>> 16) & 0xffff;
  if (mode === 0) return;
  const type = mode & 0xf000;
  const directory = entry.name.endsWith('/');
  if ((directory && type !== 0x4000) || (!directory && type !== 0x8000)) {
    const entryType =
      type === 0xa000
        ? 'symlink'
        : type === 0x4000
          ? 'directory'
          : `unix-mode-${type.toString(16)}`;
    fail({ kind: 'InvalidEntryType', entry: entry.name, entryType });
  }
}

function readCentralEntries(
  bytes: Uint8Array,
  limits: PluginPackageLimits,
): { entries: CentralEntry[]; centralOffset: number } {
  const eocd = findEocd(bytes);
  if (u16(bytes, eocd + 4) !== 0 || u16(bytes, eocd + 6) !== 0) {
    fail({ kind: 'UnsupportedArchive', feature: 'multi-disk ZIP' });
  }
  const diskEntries = u16(bytes, eocd + 8);
  const entryCount = u16(bytes, eocd + 10);
  if (diskEntries !== entryCount)
    fail({
      kind: 'MalformedArchive',
      detail: 'central-directory entry counts disagree',
    });
  if (entryCount > limits.maxEntries)
    fail({ kind: 'LimitExceeded', limit: 'entryCount' });
  const centralSize = u32(bytes, eocd + 12);
  const centralOffset = u32(bytes, eocd + 16);
  if (centralOffset === ZIP64_SENTINEL || centralSize === ZIP64_SENTINEL)
    fail({ kind: 'UnsupportedArchive', feature: 'ZIP64' });
  ensureRange(bytes, centralOffset, centralSize);
  if (centralOffset + centralSize !== eocd)
    fail({
      kind: 'MalformedArchive',
      detail: 'central directory is not contiguous with EOCD',
    });

  const entries: CentralEntry[] = [];
  const rawNames = new Set<string>();
  const normalizedNames = new Set<string>();
  let offset = centralOffset;
  let totalUncompressed = 0;
  for (let index = 0; index < entryCount; index += 1) {
    if (u32(bytes, offset) !== CENTRAL_SIGNATURE)
      fail({
        kind: 'MalformedArchive',
        detail: 'invalid central-directory signature',
      });
    const nameLength = u16(bytes, offset + 28);
    const extraLength = u16(bytes, offset + 30);
    const commentLength = u16(bytes, offset + 32);
    const recordLength = 46 + nameLength + extraLength + commentLength;
    ensureRange(bytes, offset, recordLength);
    const nameBytes = bytes.slice(offset + 46, offset + 46 + nameLength);
    const flags = u16(bytes, offset + 8);
    if ((flags & UTF8_FLAG) === 0 && nameBytes.some((byte) => byte > 0x7f)) {
      fail({
        kind: 'InvalidPath',
        reason: 'non-ASCII entry names must set the UTF-8 flag',
      });
    }
    const name = validatePath(decodeName(nameBytes), limits);
    const raw = rawKey(nameBytes);
    if (rawNames.has(raw))
      fail({ kind: 'DuplicateEntry', entry: name, duplicateKind: 'raw' });
    if (normalizedNames.has(name))
      fail({
        kind: 'DuplicateEntry',
        entry: name,
        duplicateKind: 'normalized',
      });
    rawNames.add(raw);
    normalizedNames.add(name);

    const compressedSize = u32(bytes, offset + 20);
    const uncompressedSize = u32(bytes, offset + 24);
    const localOffset = u32(bytes, offset + 42);
    if (
      compressedSize === ZIP64_SENTINEL ||
      uncompressedSize === ZIP64_SENTINEL ||
      localOffset === ZIP64_SENTINEL
    ) {
      fail({ kind: 'UnsupportedArchive', feature: 'ZIP64' });
    }
    if (compressedSize > limits.maxEntryCompressedBytes)
      fail({
        kind: 'LimitExceeded',
        limit: 'entryCompressedBytes',
        entry: name,
      });
    if (uncompressedSize > limits.maxEntryUncompressedBytes)
      fail({
        kind: 'LimitExceeded',
        limit: 'entryUncompressedBytes',
        entry: name,
      });
    if (
      compressedSize > 0 &&
      uncompressedSize / compressedSize > limits.maxCompressionRatio
    ) {
      fail({ kind: 'LimitExceeded', limit: 'compressionRatio', entry: name });
    }
    totalUncompressed += uncompressedSize;
    if (totalUncompressed > limits.maxTotalUncompressedBytes)
      fail({ kind: 'LimitExceeded', limit: 'totalUncompressedBytes' });

    const entry: CentralEntry = {
      name,
      nameBytes,
      flags,
      method: u16(bytes, offset + 10),
      crc: u32(bytes, offset + 16),
      compressedSize,
      uncompressedSize,
      externalAttributes: u32(bytes, offset + 38),
      localOffset,
      madeByOs: u16(bytes, offset + 4) >>> 8,
    };
    if ((entry.flags & ENCRYPTED_FLAG) !== 0)
      fail({ kind: 'UnsupportedArchive', feature: 'encrypted entries' });
    if ((entry.flags & ~SUPPORTED_FLAGS) !== 0)
      fail({
        kind: 'UnsupportedArchive',
        feature: 'general-purpose ZIP flags',
      });
    if (entry.method !== 0 && entry.method !== 8)
      fail({
        kind: 'UnsupportedArchive',
        feature: `compression method ${entry.method}`,
      });
    if (entry.method !== 8 && (entry.flags & DEFLATE_OPTION_FLAGS) !== 0) {
      fail({
        kind: 'UnsupportedArchive',
        feature: 'DEFLATE flags on a stored entry',
      });
    }
    validateEntryType(entry);
    entries.push(entry);
    offset += recordLength;
  }
  if (offset !== centralOffset + centralSize)
    fail({
      kind: 'MalformedArchive',
      detail: 'central-directory size does not match records',
    });
  return { entries, centralOffset };
}

function sameBytes(left: Uint8Array, right: Uint8Array): boolean {
  return (
    left.length === right.length &&
    left.every((byte, index) => byte === right[index])
  );
}

function crc32(bytes: Uint8Array): number {
  let crc = 0xffffffff;
  for (const byte of bytes) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit += 1)
      crc = (crc >>> 1) ^ (0xedb88320 & -(crc & 1));
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function inflateBounded(
  compressed: Uint8Array,
  entry: CentralEntry,
  limits: PluginPackageLimits,
): Uint8Array {
  // One probe byte makes a forged undersized central-directory value observable.
  // fflate writes into this caller-owned buffer and cannot grow it internally.
  const allocation = Math.min(
    entry.uncompressedSize + 1,
    limits.maxEntryUncompressedBytes + 1,
  );
  const output = inflateSync(compressed, { out: new Uint8Array(allocation) });
  if (output.length > entry.uncompressedSize) {
    fail({
      kind: 'LimitExceeded',
      limit: 'entryUncompressedBytes',
      entry: entry.name,
    });
  }
  return output;
}

function readEntry(
  bytes: Uint8Array,
  entry: CentralEntry,
  centralOffset: number,
  limits: PluginPackageLimits,
): Uint8Array {
  const offset = entry.localOffset;
  if (offset >= centralOffset || u32(bytes, offset) !== LOCAL_SIGNATURE)
    fail({ kind: 'MalformedArchive', detail: 'invalid local-file header' });
  const flags = u16(bytes, offset + 6);
  const method = u16(bytes, offset + 8);
  const localCrc = u32(bytes, offset + 14);
  const localCompressedSize = u32(bytes, offset + 18);
  const localUncompressedSize = u32(bytes, offset + 22);
  const nameLength = u16(bytes, offset + 26);
  const extraLength = u16(bytes, offset + 28);
  ensureRange(bytes, offset, 30 + nameLength + extraLength);
  const localName = bytes.slice(offset + 30, offset + 30 + nameLength);
  const mismatch = (field: string): never =>
    fail({ kind: 'MetadataMismatch', entry: entry.name, field });
  if (!sameBytes(localName, entry.nameBytes)) mismatch('name');
  if (flags !== entry.flags) mismatch('flags');
  if (method !== entry.method) mismatch('method');
  const hasDescriptor = (flags & DESCRIPTOR_FLAG) !== 0;
  if (!hasDescriptor) {
    if (localCrc !== entry.crc) mismatch('crc32');
    if (localCompressedSize !== entry.compressedSize)
      mismatch('compressedSize');
    if (localUncompressedSize !== entry.uncompressedSize)
      mismatch('uncompressedSize');
  } else {
    if (localCrc !== 0 && localCrc !== entry.crc) mismatch('crc32');
    if (
      localCompressedSize !== 0 &&
      localCompressedSize !== entry.compressedSize
    )
      mismatch('compressedSize');
    if (
      localUncompressedSize !== 0 &&
      localUncompressedSize !== entry.uncompressedSize
    )
      mismatch('uncompressedSize');
  }

  const dataOffset = offset + 30 + nameLength + extraLength;
  ensureRange(bytes, dataOffset, entry.compressedSize);
  const dataEnd = dataOffset + entry.compressedSize;
  if (dataEnd > centralOffset)
    fail({
      kind: 'MalformedArchive',
      detail: 'entry data overlaps central directory',
    });
  if (hasDescriptor) {
    const signed =
      dataEnd + 16 <= centralOffset &&
      u32(bytes, dataEnd) === DESCRIPTOR_SIGNATURE;
    const descriptorOffset = signed ? dataEnd + 4 : dataEnd;
    ensureRange(bytes, descriptorOffset, 12);
    if (u32(bytes, descriptorOffset) !== entry.crc)
      mismatch('dataDescriptor.crc32');
    if (u32(bytes, descriptorOffset + 4) !== entry.compressedSize)
      mismatch('dataDescriptor.compressedSize');
    if (u32(bytes, descriptorOffset + 8) !== entry.uncompressedSize)
      mismatch('dataDescriptor.uncompressedSize');
  }

  const compressed = bytes.subarray(dataOffset, dataEnd);
  let content: Uint8Array;
  try {
    content =
      entry.method === 0
        ? compressed.slice()
        : inflateBounded(compressed, entry, limits);
  } catch (error) {
    if (error instanceof ArchiveFailure) throw error;
    fail({
      kind: 'MalformedArchive',
      detail: `cannot decompress ${entry.name}`,
    });
  }
  if (content.length !== entry.uncompressedSize)
    mismatch('actualUncompressedSize');
  if (crc32(content) !== entry.crc)
    fail({ kind: 'ChecksumMismatch', entry: entry.name });
  return content;
}

export async function parsePluginPackage(
  input: Uint8Array,
  limits: PluginPackageLimits = DEFAULT_PLUGIN_PACKAGE_LIMITS,
): Promise<PluginPackageResult> {
  try {
    if (input.length > limits.maxArchiveBytes)
      fail({ kind: 'LimitExceeded', limit: 'archiveBytes' });
    const bytes = input.slice();
    const { entries, centralOffset } = readCentralEntries(bytes, limits);
    const files = new Map<string, Uint8Array>();
    for (const entry of entries) {
      const content = readEntry(bytes, entry, centralOffset, limits);
      if (!entry.name.endsWith('/')) files.set(entry.name, content);
    }
    const manifestBytes = files.get('/manifest.json');
    if (!manifestBytes)
      return {
        ok: false,
        error: {
          kind: 'InvalidManifest',
          issues: Object.freeze(['missing /manifest.json']),
        },
      };
    const parsedManifest = parsePluginManifest(manifestBytes, limits);
    if (!parsedManifest.ok) return parsedManifest;
    if (!files.has(parsedManifest.manifest.main.path)) {
      return {
        ok: false,
        error: {
          kind: 'MissingEntrypoint',
          role: 'main',
          path: parsedManifest.manifest.main.path,
        },
      };
    }
    if (
      parsedManifest.manifest.ui &&
      !files.has(parsedManifest.manifest.ui.path)
    ) {
      return {
        ok: false,
        error: {
          kind: 'MissingEntrypoint',
          role: 'ui',
          path: parsedManifest.manifest.ui.path,
        },
      };
    }
    return {
      ok: true,
      artifact: Object.freeze({
        manifest: parsedManifest.manifest,
        files: new ImmutableFileMap(files),
      }),
    };
  } catch (error) {
    if (error instanceof ArchiveFailure)
      return { ok: false, error: Object.freeze(error.packageError) };
    return {
      ok: false,
      error: {
        kind: 'MalformedArchive',
        detail: 'unexpected archive parser failure',
      },
    };
  }
}
