import { deflateSync } from 'fflate';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import { parsePluginPackage } from '../../src/package/archive';
import {
  DEFAULT_PLUGIN_PACKAGE_LIMITS,
  type PluginPackageLimits,
} from '../../src/package/types';

const encoder = new TextEncoder();

function crc32(bytes: Uint8Array): number {
  let crc = 0xffffffff;
  for (const byte of bytes) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit += 1)
      crc = (crc >>> 1) ^ (0xedb88320 & -(crc & 1));
  }
  return (crc ^ 0xffffffff) >>> 0;
}

interface ZipEntryFixture {
  readonly name: string;
  readonly content: Uint8Array;
  readonly method?: 0 | 8;
  readonly dataDescriptor?: boolean;
  readonly flags?: number;
  readonly localNameBytes?: Uint8Array;
  readonly centralNameBytes?: Uint8Array;
  readonly localCrc?: number;
  readonly centralCrc?: number;
  readonly localCompressedSize?: number;
  readonly centralCompressedSize?: number;
  readonly localUncompressedSize?: number;
  readonly centralUncompressedSize?: number;
  readonly externalAttributes?: number;
}

function zip(entries: readonly ZipEntryFixture[]): Uint8Array {
  const locals: number[] = [];
  const central: number[] = [];
  let localOffset = 0;
  const u16 = (target: number[], value: number) =>
    target.push(value & 0xff, (value >>> 8) & 0xff);
  const u32 = (target: number[], value: number) => {
    u16(target, value & 0xffff);
    u16(target, value >>> 16);
  };

  for (const fixture of entries) {
    const method = fixture.method ?? 0;
    const compressed =
      method === 8 ? deflateSync(fixture.content) : fixture.content;
    const localName = fixture.localNameBytes ?? encoder.encode(fixture.name);
    const centralName =
      fixture.centralNameBytes ?? encoder.encode(fixture.name);
    const checksum = crc32(fixture.content);
    const flags =
      fixture.flags ?? 0x0800 | (fixture.dataDescriptor ? 0x0008 : 0);
    u32(locals, 0x04034b50);
    u16(locals, 20);
    u16(locals, flags);
    u16(locals, method);
    u16(locals, 0);
    u16(locals, 0);
    u32(locals, fixture.dataDescriptor ? 0 : (fixture.localCrc ?? checksum));
    u32(
      locals,
      fixture.dataDescriptor
        ? 0
        : (fixture.localCompressedSize ?? compressed.length),
    );
    u32(
      locals,
      fixture.dataDescriptor
        ? 0
        : (fixture.localUncompressedSize ?? fixture.content.length),
    );
    u16(locals, localName.length);
    u16(locals, 0);
    locals.push(...localName, ...compressed);
    if (fixture.dataDescriptor) {
      u32(locals, 0x08074b50);
      u32(locals, fixture.localCrc ?? checksum);
      u32(locals, fixture.localCompressedSize ?? compressed.length);
      u32(locals, fixture.localUncompressedSize ?? fixture.content.length);
    }

    u32(central, 0x02014b50);
    u16(central, 0x0314);
    u16(central, 20);
    u16(central, flags);
    u16(central, method);
    u16(central, 0);
    u16(central, 0);
    u32(central, fixture.centralCrc ?? checksum);
    u32(central, fixture.centralCompressedSize ?? compressed.length);
    u32(central, fixture.centralUncompressedSize ?? fixture.content.length);
    u16(central, centralName.length);
    u16(central, 0);
    u16(central, 0);
    u16(central, 0);
    u16(central, 0);
    u32(central, fixture.externalAttributes ?? 0x81a40000);
    u32(central, localOffset);
    central.push(...centralName);
    localOffset = locals.length;
  }

  const centralOffset = locals.length;
  const result = [...locals, ...central];
  u32(result, 0x06054b50);
  u16(result, 0);
  u16(result, 0);
  u16(result, entries.length);
  u16(result, entries.length);
  u32(result, central.length);
  u32(result, centralOffset);
  u16(result, 0);
  return Uint8Array.from(result);
}

function manifest(overrides: Record<string, unknown> = {}): Uint8Array {
  return encoder.encode(
    JSON.stringify({
      manifestVersion: 1,
      id: 'dev.crystal.example',
      name: 'Example',
      version: '1.0.0',
      dialect: 'universal',
      main: { path: 'main.js' },
      permissions: [],
      ...overrides,
    }),
  );
}

const main = encoder.encode('export default {};');
const artifact = (
  manifestBytes = manifest(),
  extra: readonly ZipEntryFixture[] = [],
) =>
  zip([
    { name: '/manifest.json', content: manifestBytes },
    { name: 'main.js', content: main },
    ...extra,
  ]);

function limits(overrides: Partial<PluginPackageLimits>): PluginPackageLimits {
  return Object.freeze({ ...DEFAULT_PLUGIN_PACKAGE_LIMITS, ...overrides });
}

async function expectError(
  bytes: Uint8Array,
  kind: string,
  packageLimits?: PluginPackageLimits,
): Promise<Record<string, unknown>> {
  const result = await parsePluginPackage(bytes, packageLimits);
  expect(result.ok).toBe(false);
  if (result.ok) throw new Error('expected package rejection');
  expect(result.error.kind).toBe(kind);
  return result.error as unknown as Record<string, unknown>;
}

describe('parsePluginPackage', () => {
  it('returns immutable validated bytes for stored and deflated entries', async () => {
    const result = await parsePluginPackage(
      zip([
        { name: '/manifest.json', content: manifest(), method: 8 },
        { name: 'main.js', content: main, method: 8, dataDescriptor: true },
      ]),
    );

    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.artifact.manifest.id).toBe('dev.crystal.example');
      const firstRead = result.artifact.files.get('main.js')!;
      firstRead[0] = 0;
      expect(result.artifact.files.get('main.js')).toEqual(main);
      expect(Object.isFrozen(result.artifact.manifest)).toBe(true);
    }
  });

  it.each([
    ['../main.js', 'InvalidPath'],
    ['/main.js', 'InvalidPath'],
    ['C:\\main.js', 'InvalidPath'],
    ['folder\\main.js', 'InvalidPath'],
    ['folder/./main.js', 'InvalidPath'],
    ['folder/../main.js', 'InvalidPath'],
    ['main\0.js', 'InvalidPath'],
  ])('rejects unsafe path %s', async (name, kind) => {
    await expectError(artifact(manifest(), [{ name, content: main }]), kind);
  });

  it('rejects duplicate raw and Unicode-normalized names before extraction', async () => {
    const raw = await expectError(
      artifact(manifest(), [{ name: 'main.js', content: main }]),
      'DuplicateEntry',
    );
    expect(raw.duplicateKind).toBe('raw');
    const normalized = await expectError(
      artifact(manifest(), [
        { name: 'caf\u00e9.js', content: main },
        { name: 'cafe\u0301.js', content: main },
      ]),
      'DuplicateEntry',
    );
    expect(normalized.duplicateKind).toBe('normalized');
  });

  it('rejects malformed UTF-8 entry names', async () => {
    await expectError(
      artifact(manifest(), [
        {
          name: 'placeholder',
          localNameBytes: Uint8Array.of(0xc3, 0x28),
          centralNameBytes: Uint8Array.of(0xc3, 0x28),
          content: main,
        },
      ]),
      'InvalidPath',
    );
  });

  it('rejects ambiguous legacy names and unsupported ZIP flags', async () => {
    await expectError(
      artifact(manifest(), [{ name: 'caf\u00e9.js', content: main, flags: 0 }]),
      'InvalidPath',
    );
    await expectError(
      artifact(manifest(), [
        { name: 'secret.js', content: main, flags: 0x0801 },
      ]),
      'UnsupportedArchive',
    );
  });

  it('rejects local/central metadata conflicts', async () => {
    const name = await expectError(
      artifact(manifest(), [
        {
          name: 'asset.js',
          localNameBytes: encoder.encode('other.js'),
          content: main,
        },
      ]),
      'MetadataMismatch',
    );
    expect(name.field).toBe('name');
    const size = await expectError(
      artifact(manifest(), [
        {
          name: 'asset.js',
          content: main,
          localUncompressedSize: main.length + 1,
        },
      ]),
      'MetadataMismatch',
    );
    expect(size.field).toBe('uncompressedSize');
    const descriptor = await expectError(
      artifact(manifest(), [
        { name: 'asset.js', content: main, dataDescriptor: true, localCrc: 1 },
      ]),
      'MetadataMismatch',
    );
    expect(descriptor.field).toBe('dataDescriptor.crc32');
  });

  it('verifies content checksums after extraction', async () => {
    await expectError(
      artifact(manifest(), [
        { name: 'asset.js', content: main, localCrc: 1, centralCrc: 1 },
      ]),
      'ChecksumMismatch',
    );
  });

  it('rejects symbolic links and other non-regular entries', async () => {
    const error = await expectError(
      artifact(manifest(), [
        {
          name: 'link',
          content: encoder.encode('main.js'),
          externalAttributes: 0xa1ff0000,
        },
      ]),
      'InvalidEntryType',
    );
    expect(error.entryType).toBe('symlink');
  });

  it('checks actual decompressed bytes rather than trusting forged sizes', async () => {
    const payload = new Uint8Array(4_096).fill(65);
    const error = await expectError(
      artifact(manifest(), [
        {
          name: 'bomb.bin',
          content: payload,
          method: 8,
          localUncompressedSize: 32,
          centralUncompressedSize: 32,
        },
      ]),
      'LimitExceeded',
      limits({ maxEntryUncompressedBytes: 64, maxCompressionRatio: 10_000 }),
    );
    expect(error.limit).toBe('entryUncompressedBytes');
    await expectError(
      artifact(manifest(), [
        {
          name: 'truncated.bin',
          content: payload,
          method: 8,
          localCompressedSize: 1,
          centralCompressedSize: 1,
        },
      ]),
      'MalformedArchive',
      limits({ maxCompressionRatio: 10_000 }),
    );
  });

  it.each([
    ['entryCount', { maxEntries: 1 }],
    ['archiveBytes', { maxArchiveBytes: 10 }],
    ['pathBytes', { maxPathBytes: 5 }],
    ['pathDepth', { maxPathDepth: 0 }],
    ['entryCompressedBytes', { maxEntryCompressedBytes: 4 }],
    ['entryUncompressedBytes', { maxEntryUncompressedBytes: 4 }],
    ['totalUncompressedBytes', { maxTotalUncompressedBytes: 20 }],
  ] as const)('enforces the %s ceiling', async (limitName, override) => {
    const error = await expectError(
      artifact(),
      'LimitExceeded',
      limits(override),
    );
    expect(error.limit).toBe(limitName);
  });

  it('applies a separate small ceiling to manifest content', async () => {
    const error = await expectError(
      artifact(),
      'LimitExceeded',
      limits({ maxManifestBytes: 8 }),
    );
    expect(error.limit).toBe('manifestBytes');
  });

  it('rejects excessive declared compression ratios before extraction', async () => {
    const error = await expectError(
      artifact(manifest(), [
        {
          name: 'ratio.bin',
          content: new Uint8Array(1_000).fill(1),
          method: 8,
        },
      ]),
      'LimitExceeded',
      limits({ maxCompressionRatio: 2 }),
    );
    expect(error.limit).toBe('compressionRatio');
  });

  it.each([
    ['invalid JSON', encoder.encode('{'), 'InvalidManifest'],
    ['invalid UTF-8 JSON', Uint8Array.of(0xc3, 0x28), 'InvalidManifest'],
    [
      'wrong schema version',
      manifest({ manifestVersion: 2 }),
      'InvalidManifest',
    ],
    ['invalid plugin ID', manifest({ id: 'Display Name' }), 'InvalidManifest'],
    ['empty display name', manifest({ name: '   ' }), 'InvalidManifest'],
    [
      'non-semantic version',
      manifest({ version: 'latest' }),
      'InvalidManifest',
    ],
    ['unknown dialect', manifest({ dialect: 'crystal' }), 'InvalidManifest'],
    [
      'URL main',
      manifest({ main: { path: 'https://evil.example/main.js' } }),
      'InvalidManifest',
    ],
    [
      'same main and UI',
      manifest({ ui: { path: 'main.js' } }),
      'InvalidManifest',
    ],
    [
      'non-exact origin',
      manifest({ network: { allowedOrigins: ['https://api.example/path'] } }),
      'InvalidManifest',
    ],
    [
      'duplicate permissions',
      manifest({ permissions: ['document.read', 'document.read'] }),
      'InvalidManifest',
    ],
    ['unknown manifest field', manifest({ surprise: true }), 'InvalidManifest'],
  ])('rejects %s', async (_label, bytes, kind) => {
    await expectError(artifact(bytes), kind);
  });

  it('requires every declared entrypoint and permits unrelated assets', async () => {
    await expectError(
      artifact(manifest({ main: { path: 'missing.js' } })),
      'MissingEntrypoint',
    );
    const missingUi = await expectError(
      artifact(manifest({ ui: { path: 'ui.html' } })),
      'MissingEntrypoint',
    );
    expect(missingUi.role).toBe('ui');
    const result = await parsePluginPackage(
      artifact(manifest(), [
        { name: 'assets/icon.svg', content: encoder.encode('<svg/>') },
      ]),
    );
    expect(result.ok).toBe(true);
  });

  it('is total for arbitrary archive bytes and arbitrary UTF-8 paths', async () => {
    await fc.assert(
      fc.asyncProperty(fc.uint8Array({ maxLength: 2_048 }), async (bytes) => {
        const result = await parsePluginPackage(bytes);
        expect(typeof result.ok).toBe('boolean');
      }),
      { numRuns: 100 },
    );
    await fc.assert(
      fc.asyncProperty(fc.string({ maxLength: 80 }), async (name) => {
        const result = await parsePluginPackage(
          artifact(manifest(), [{ name, content: main }]),
        );
        expect(typeof result.ok).toBe('boolean');
      }),
      { numRuns: 100 },
    );
  });
});
