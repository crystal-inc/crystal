import { PenpotImportError } from './PenpotImportError';
import JSZip, { type JSZipObject } from 'jszip';
import { Inflate } from 'pako';

export interface PenpotImportLimits {
  readonly maxInputBytes: number;
  readonly maxEntries: number;
  readonly maxEntryExpandedBytes: number;
  readonly maxTotalExpandedBytes: number;
  readonly maxCompressionRatio: number;
  readonly maxFiles: number;
  readonly maxPagesPerFile: number;
  readonly maxShapesPerPage: number;
}

export const DEFAULT_PENPOT_IMPORT_LIMITS: Readonly<PenpotImportLimits> = {
  maxInputBytes: 256 * 1024 * 1024,
  maxEntries: 40_000,
  maxEntryExpandedBytes: 64 * 1024 * 1024,
  maxTotalExpandedBytes: 512 * 1024 * 1024,
  maxCompressionRatio: 200,
  maxFiles: 64,
  maxPagesPerFile: 1_000,
  maxShapesPerPage: 10_001,
};

export interface ParsedPenpotShape {
  readonly id: string;
  readonly name: string;
  readonly type: string;
  readonly parentId: string;
  readonly frameId: string;
  readonly pageId?: string;
  readonly shapes?: readonly string[];
  readonly x?: number | null;
  readonly y?: number | null;
  readonly width?: number | null;
  readonly height?: number | null;
  readonly hidden?: boolean;
  readonly blocked?: boolean;
  readonly opacity?: number;
  readonly rotation?: number | null;
  readonly flipX?: boolean | null;
  readonly flipY?: boolean | null;
  readonly transform?: readonly number[] | Readonly<Record<string, unknown>>;
  readonly showContent?: boolean;
  readonly constraintsH?: string;
  readonly constraintsV?: string;
  readonly blendMode?: string;
  readonly layout?: string;
  readonly layoutFlexDir?: string;
  readonly layoutGap?: Readonly<Record<string, unknown>>;
  readonly layoutWrapType?: string;
  readonly layoutPaddingType?: string;
  readonly layoutPadding?: Readonly<Record<string, unknown>>;
  readonly layoutJustifyContent?: string;
  readonly layoutAlignItems?: string;
  readonly layoutAlignContent?: string;
  readonly layoutItemMarginType?: string;
  readonly layoutItemMargin?: Readonly<Record<string, unknown>>;
  readonly layoutItemHSizing?: string;
  readonly layoutItemVSizing?: string;
  readonly layoutItemAlignSelf?: string;
  readonly layoutItemAbsolute?: boolean;
  readonly layoutItemMinW?: number;
  readonly layoutItemMaxW?: number;
  readonly layoutItemMinH?: number;
  readonly layoutItemMaxH?: number;
  readonly fills?: readonly unknown[];
  readonly strokes?: readonly unknown[];
  readonly shadow?: readonly unknown[];
  readonly blur?: unknown;
  readonly backgroundBlur?: unknown;
  readonly grids?: readonly unknown[];
  readonly interactions?: readonly unknown[];
  readonly exports?: readonly unknown[];
  readonly appliedTokens?: Readonly<Record<string, unknown>>;
  readonly pluginData?: Readonly<Record<string, unknown>>;
  readonly content?: unknown;
  readonly metadata?: Readonly<Record<string, unknown>>;
  readonly componentId?: string;
  readonly componentFile?: string;
  readonly shapeRef?: string;
  readonly [key: string]: unknown;
}

export interface ParsedPenpotPage {
  readonly id: string;
  readonly name: string;
  readonly index: number;
  readonly shapes: readonly ParsedPenpotShape[];
}

export interface ParsedPenpotDocument {
  readonly id: string;
  readonly name: string;
  readonly features: readonly string[];
  readonly pages: readonly ParsedPenpotPage[];
}

export interface ParsedPenpotFile {
  readonly generatedBy?: string;
  readonly files: readonly ParsedPenpotDocument[];
}

interface PenpotManifestFile {
  readonly id: string;
  readonly name: string;
  readonly features: readonly string[];
}

interface PenpotManifest {
  readonly version: number;
  readonly type: string;
  readonly generatedBy?: string;
  readonly files: readonly PenpotManifestFile[];
}

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function uuid(value: string, label: string): string {
  if (!UUID_PATTERN.test(value)) throw importError(`${label} must be a UUID`);
  return value;
}

function importError(detail: string): Error {
  return new PenpotImportError(
    'invalid-design',
    `Invalid .penpot file: ${detail}`,
  );
}

function budgetError(detail: string): Error {
  return new PenpotImportError(
    'limit-exceeded',
    `This .penpot file is too large or compressed too heavily (${detail}).`,
  );
}

function record(value: unknown, label: string): Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw importError(`${label} must be a JSON object`);
  }
  return value as Record<string, unknown>;
}

function stringField(
  value: Record<string, unknown>,
  field: string,
  label: string,
): string {
  const fieldValue = value[field];
  if (typeof fieldValue !== 'string' || fieldValue.length === 0) {
    throw importError(`${label}.${field} must be a non-empty string`);
  }
  return fieldValue;
}

function stringArray(value: unknown, label: string): readonly string[] {
  if (
    !Array.isArray(value) ||
    value.some((entry) => typeof entry !== 'string')
  ) {
    throw importError(`${label} must be an array of strings`);
  }
  return value;
}

function centralDirectorySizes(entry: JSZipObject): {
  compressed?: number;
  expanded?: number;
} {
  const data = (
    entry as unknown as {
      _data?: { compressedSize?: number; uncompressedSize?: number };
    }
  )._data;
  return { compressed: data?.compressedSize, expanded: data?.uncompressedSize };
}

interface AdvertisedEntrySize {
  readonly compressed: number | undefined;
  readonly expanded: number;
}

interface LoadedCompressedEntry {
  readonly compressedSize: number;
  readonly uncompressedSize: number;
  readonly compressedContent: Uint8Array | ArrayBuffer | string;
  readonly compression: { readonly magic: string };
}

function loadedCompressedEntry(entry: JSZipObject): LoadedCompressedEntry {
  const data = (entry as unknown as { _data?: unknown })._data;
  if (
    !data ||
    typeof data !== 'object' ||
    typeof (data as LoadedCompressedEntry).compressedSize !== 'number' ||
    typeof (data as LoadedCompressedEntry).uncompressedSize !== 'number' ||
    typeof (data as LoadedCompressedEntry).compression?.magic !== 'string' ||
    !('compressedContent' in data)
  ) {
    throw importError(`cannot safely stream ZIP entry ${entry.name}`);
  }
  return data as LoadedCompressedEntry;
}

function bytesOf(value: Uint8Array | ArrayBuffer | string): Uint8Array {
  if (value instanceof Uint8Array) return value;
  if (value instanceof ArrayBuffer) return new Uint8Array(value);
  const bytes = new Uint8Array(value.length);
  for (let index = 0; index < value.length; index++)
    bytes[index] = value.charCodeAt(index) & 0xff;
  return bytes;
}

function concatBytes(
  chunks: readonly Uint8Array[],
  length: number,
): Uint8Array {
  const output = new Uint8Array(length);
  let offset = 0;
  for (const chunk of chunks) {
    output.set(chunk, offset);
    offset += chunk.length;
  }
  return output;
}

function inflateEntryBounded(
  entry: JSZipObject,
  declared: AdvertisedEntrySize,
  limits: PenpotImportLimits,
  ledger: { expandedBytes: number },
): Uint8Array {
  const data = loadedCompressedEntry(entry);
  const compressed = bytesOf(data.compressedContent);
  const priorTotal = ledger.expandedBytes - declared.expanded;
  let expanded = 0;
  const chunks: Uint8Array[] = [];
  const accept = (chunk: Uint8Array): void => {
    expanded += chunk.length;
    if (expanded > limits.maxEntryExpandedBytes) {
      throw budgetError(`entry ${entry.name} exceeds the expanded-size limit`);
    }
    if (priorTotal + expanded > limits.maxTotalExpandedBytes) {
      throw budgetError('ZIP expanded-size total exceeds the limit');
    }
    if (
      compressed.length > 0 &&
      expanded / compressed.length > limits.maxCompressionRatio
    ) {
      throw budgetError(
        `entry ${entry.name} exceeds the compression-ratio limit`,
      );
    }
    chunks.push(chunk);
  };

  if (data.compression.magic === '\x00\x00') {
    accept(compressed);
  } else if (data.compression.magic === '\x08\x00') {
    const inflater = new Inflate({ raw: true, chunkSize: 64 * 1024 });
    let endStatus: number | undefined;
    inflater.onData = (chunk) => accept(bytesOf(chunk));
    inflater.onEnd = (status) => {
      endStatus = status;
    };
    inflater.push(compressed, true);
    if (inflater.err !== 0 || endStatus !== 0) {
      throw importError(`${entry.name} has invalid deflate data`);
    }
  } else {
    throw importError(`unsupported ZIP compression for ${entry.name}`);
  }

  if (expanded !== declared.expanded || expanded !== data.uncompressedSize) {
    throw importError(`${entry.name} expanded-size mismatch`);
  }

  ledger.expandedBytes = priorTotal + expanded;
  return concatBytes(chunks, expanded);
}

async function readJson(
  entry: JSZipObject,
  advertised: ReadonlyMap<string, AdvertisedEntrySize>,
  limits: PenpotImportLimits,
  ledger: { expandedBytes: number },
): Promise<unknown> {
  const declared = advertised.get(entry.name);
  if (!declared) {
    throw importError(`cannot safely stream ZIP entry ${entry.name}`);
  }
  const bytes = inflateEntryBounded(entry, declared, limits, ledger);
  if (bytes.length > limits.maxEntryExpandedBytes) {
    throw budgetError(`entry ${entry.name} exceeds the expanded-size limit`);
  }
  if (ledger.expandedBytes > limits.maxTotalExpandedBytes) {
    throw budgetError('ZIP expanded-size total exceeds the limit');
  }
  try {
    return JSON.parse(new TextDecoder().decode(bytes)) as unknown;
  } catch {
    throw importError(`${entry.name} does not contain valid JSON`);
  }
}

function validateEntries(
  zip: JSZip,
  limits: PenpotImportLimits,
): {
  advertised: ReadonlyMap<string, AdvertisedEntrySize>;
  ledger: { expandedBytes: number };
} {
  const entries = Object.values(zip.files);
  if (entries.length > limits.maxEntries) {
    throw budgetError('too many ZIP entries');
  }
  const advertised = new Map<string, AdvertisedEntrySize>();
  const ledger = { expandedBytes: 0 };
  for (const entry of entries) {
    if (entry.dir) continue;
    if (
      entry.name.startsWith('/') ||
      entry.name.includes('\\') ||
      entry.name.split('/').includes('..')
    ) {
      throw importError(`unsafe archive path ${JSON.stringify(entry.name)}`);
    }
    const { compressed, expanded } = centralDirectorySizes(entry);
    if (expanded === undefined) continue;
    advertised.set(entry.name, { compressed, expanded });
    if (expanded > limits.maxEntryExpandedBytes) {
      throw budgetError(`entry ${entry.name} exceeds the expanded-size limit`);
    }
    ledger.expandedBytes += expanded;
    if (ledger.expandedBytes > limits.maxTotalExpandedBytes) {
      throw budgetError('ZIP expanded-size total exceeds the limit');
    }
    if (
      compressed !== undefined &&
      compressed > 0 &&
      expanded / compressed > limits.maxCompressionRatio
    ) {
      throw budgetError(
        `entry ${entry.name} exceeds the compression-ratio limit`,
      );
    }
  }
  return { advertised, ledger };
}

function parseManifest(
  value: unknown,
  limits: PenpotImportLimits,
): PenpotManifest {
  const manifest = record(value, 'manifest');
  if (manifest.version !== 1) {
    throw importError(
      `unsupported manifest version ${String(manifest.version)}`,
    );
  }
  if (manifest.type !== 'penpot/export-files') {
    throw importError(`unsupported manifest type ${String(manifest.type)}`);
  }
  if (!Array.isArray(manifest.files) || manifest.files.length === 0) {
    throw importError('manifest.files must contain at least one file');
  }
  if (manifest.files.length > limits.maxFiles) {
    throw budgetError('manifest contains too many files');
  }
  const seen = new Set<string>();
  const files = manifest.files.map((rawFile, index) => {
    const file = record(rawFile, `manifest.files[${index}]`);
    const id = uuid(
      stringField(file, 'id', `manifest.files[${index}]`),
      `manifest.files[${index}].id`,
    );
    if (seen.has(id)) throw importError(`duplicate manifest file id ${id}`);
    seen.add(id);
    return {
      id,
      name: stringField(file, 'name', `manifest.files[${index}]`),
      features: stringArray(file.features, `manifest.files[${index}].features`),
    };
  });
  return {
    version: 1,
    type: 'penpot/export-files',
    ...(typeof manifest.generatedBy === 'string'
      ? { generatedBy: manifest.generatedBy }
      : {}),
    files,
  };
}

function parseShape(
  value: unknown,
  pathId: string,
  pageId: string,
): ParsedPenpotShape {
  const shape = record(value, `shape ${pathId}`);
  uuid(pathId, 'shape archive path id');
  const id = uuid(
    stringField(shape, 'id', `shape ${pathId}`),
    `shape ${pathId}.id`,
  );
  if (id !== pathId)
    throw importError(`shape id ${id} does not match archive path ${pathId}`);
  if (shape.pageId !== undefined && shape.pageId !== pageId) {
    throw importError(
      `shape ${id} pageId does not match archive path ${pageId}`,
    );
  }
  return {
    ...shape,
    id,
    name: stringField(shape, 'name', `shape ${id}`),
    type: stringField(shape, 'type', `shape ${id}`),
    parentId: uuid(
      stringField(shape, 'parentId', `shape ${id}`),
      `shape ${id}.parentId`,
    ),
    frameId: uuid(
      stringField(shape, 'frameId', `shape ${id}`),
      `shape ${id}.frameId`,
    ),
    ...(shape.shapes === undefined
      ? {}
      : { shapes: stringArray(shape.shapes, `shape ${id}.shapes`) }),
  } as ParsedPenpotShape;
}

/** Refuse a `.penpot` input over the size limit, before anything reads it. */
export function assertPenpotInputSize(
  size: number,
  limits: Pick<
    PenpotImportLimits,
    'maxInputBytes'
  > = DEFAULT_PENPOT_IMPORT_LIMITS,
): void {
  if (size > limits.maxInputBytes)
    throw budgetError('input-size limit exceeded');
}

/** The input may be the file or its bytes already read (a background task gets bytes). */
export async function parsePenpotFile(
  file: Blob | ArrayBuffer,
  overrides: Partial<PenpotImportLimits> = {},
): Promise<ParsedPenpotFile> {
  const limits = { ...DEFAULT_PENPOT_IMPORT_LIMITS, ...overrides };
  assertPenpotInputSize(
    file instanceof ArrayBuffer ? file.byteLength : file.size,
    limits,
  );
  const buffer = file instanceof ArrayBuffer ? file : await file.arrayBuffer();
  const signature = new Uint8Array(buffer, 0, Math.min(buffer.byteLength, 2));
  if (signature[0] !== 80 || signature[1] !== 75)
    throw new PenpotImportError(
      'unsupported-format',
      'expected the current ZIP+JSON export format',
    );
  const zip = await JSZip.loadAsync(buffer).catch((cause: unknown) => {
    throw new PenpotImportError(
      'invalid-design',
      'Invalid .penpot ZIP archive',
      { cause },
    );
  });
  const { advertised, ledger } = validateEntries(zip, limits);
  const manifestEntry = zip.file('manifest.json');
  if (!manifestEntry) throw importError('manifest.json is missing');
  const manifest = parseManifest(
    await readJson(manifestEntry, advertised, limits, ledger),
    limits,
  );

  const files: ParsedPenpotDocument[] = [];
  for (const manifestFile of manifest.files) {
    const metadataPath = `files/${manifestFile.id}.json`;
    const metadataEntry = zip.file(metadataPath);
    if (!metadataEntry) throw importError(`${metadataPath} is missing`);
    const metadata = record(
      await readJson(metadataEntry, advertised, limits, ledger),
      metadataPath,
    );
    if (metadata.id !== manifestFile.id) {
      throw importError(
        `file id ${String(metadata.id)} does not match archive path ${manifestFile.id}`,
      );
    }

    const pagePattern = new RegExp(
      `^files/${manifestFile.id}/pages/([^/]+)\\.json$`,
    );
    const pageEntries = Object.values(zip.files)
      .map((entry) => ({ entry, match: pagePattern.exec(entry.name) }))
      .filter(
        (
          candidate,
        ): candidate is { entry: JSZipObject; match: RegExpExecArray } =>
          !candidate.entry.dir && candidate.match !== null,
      );
    if (pageEntries.length === 0) {
      throw importError(`file ${manifestFile.id} contains no pages`);
    }
    if (pageEntries.length > limits.maxPagesPerFile) {
      throw budgetError(`file ${manifestFile.id} contains too many pages`);
    }

    const pages: ParsedPenpotPage[] = [];
    for (const { entry, match } of pageEntries) {
      const pathPageId = uuid(match[1]!, 'page archive path id');
      const page = record(
        await readJson(entry, advertised, limits, ledger),
        entry.name,
      );
      const pageId = uuid(
        stringField(page, 'id', entry.name),
        `${entry.name}.id`,
      );
      if (pageId !== pathPageId) {
        throw importError(
          `page id ${pageId} does not match archive path ${pathPageId}`,
        );
      }
      const index = page.index === undefined ? pages.length : page.index;
      if (!Number.isInteger(index) || (index as number) < 0) {
        throw importError(`${entry.name}.index must be a non-negative integer`);
      }
      const shapePattern = new RegExp(
        `^files/${manifestFile.id}/pages/${pageId}/([^/]+)\\.json$`,
      );
      const shapeEntries = Object.values(zip.files)
        .map((shapeEntry) => ({
          entry: shapeEntry,
          match: shapePattern.exec(shapeEntry.name),
        }))
        .filter(
          (
            candidate,
          ): candidate is { entry: JSZipObject; match: RegExpExecArray } =>
            !candidate.entry.dir && candidate.match !== null,
        );
      if (shapeEntries.length > limits.maxShapesPerPage) {
        throw budgetError(`page ${pageId} contains too many shapes`);
      }
      const shapes: ParsedPenpotShape[] = [];
      const seenShapeIds = new Set<string>();
      for (const shapeEntry of shapeEntries) {
        const shapeId = shapeEntry.match[1]!;
        if (seenShapeIds.has(shapeId))
          throw importError(`duplicate shape id ${shapeId}`);
        seenShapeIds.add(shapeId);
        shapes.push(
          parseShape(
            await readJson(shapeEntry.entry, advertised, limits, ledger),
            shapeId,
            pageId,
          ),
        );
      }
      const byId = new Map(shapes.map((shape) => [shape.id, shape]));
      const roots = shapes.filter((shape) => shape.parentId === shape.id);
      if (roots.length !== 1) {
        throw importError(
          `page ${pageId} must contain exactly one self-parented root frame`,
        );
      }
      for (const parent of shapes) {
        const declared = parent.shapes ?? [];
        if (new Set(declared).size !== declared.length) {
          throw importError(
            `shape ${parent.id}.shapes contains duplicate child ids`,
          );
        }
        for (const childId of declared) {
          const child = byId.get(childId);
          if (!child)
            throw importError(
              `shape ${parent.id} references missing child ${childId}`,
            );
          if (child.parentId !== parent.id) {
            throw importError(
              `shape ${parent.id} lists child ${childId} with a different parentId`,
            );
          }
        }
      }
      for (const child of shapes) {
        if (child.parentId === child.id) continue;
        const parent = byId.get(child.parentId);
        if (!parent)
          throw importError(
            `shape ${child.id} references missing parent ${child.parentId}`,
          );
        if (!(parent.shapes ?? []).includes(child.id)) {
          throw importError(
            `shape ${child.parentId} does not list child ${child.id}`,
          );
        }
      }
      for (const shape of shapes) {
        const frame = byId.get(shape.frameId);
        let ancestorId = shape.parentId;
        const seenAncestors = new Set<string>();
        let frameIsAncestor =
          shape.parentId === shape.id && shape.frameId === shape.id;
        while (!frameIsAncestor && !seenAncestors.has(ancestorId)) {
          seenAncestors.add(ancestorId);
          if (ancestorId === shape.frameId) {
            frameIsAncestor = true;
            break;
          }
          const ancestor = byId.get(ancestorId);
          if (!ancestor || ancestor.parentId === ancestor.id) break;
          ancestorId = ancestor.parentId;
        }
        if (!frameIsAncestor || frame?.type !== 'frame') {
          throw importError(
            `shape ${shape.id}.frameId must reference a containing frame ancestor`,
          );
        }
      }
      const ordered: ParsedPenpotShape[] = [];
      const visiting = new Set<string>();
      const visited = new Set<string>();
      const visit = (id: string): void => {
        if (visited.has(id)) return;
        if (visiting.has(id))
          throw importError(`shape child order contains a cycle at ${id}`);
        const shape = byId.get(id);
        if (!shape)
          throw importError(`shape child order references missing shape ${id}`);
        visiting.add(id);
        ordered.push(shape);
        for (const childId of shape.shapes ?? []) visit(childId);
        visiting.delete(id);
        visited.add(id);
      };
      visit(roots[0]!.id);
      if (visited.size !== shapes.length) {
        const disconnected = shapes.find((shape) => !visited.has(shape.id));
        throw importError(
          `shape ${disconnected?.id ?? 'unknown'} is disconnected from the page root`,
        );
      }
      pages.push({
        id: pageId,
        name: stringField(page, 'name', entry.name),
        index: index as number,
        shapes: ordered,
      });
    }
    pages.sort(
      (left, right) =>
        left.index - right.index || left.id.localeCompare(right.id),
    );
    files.push({
      id: manifestFile.id,
      name: manifestFile.name,
      features: manifestFile.features,
      pages,
    });
  }
  return {
    ...(manifest.generatedBy ? { generatedBy: manifest.generatedBy } : {}),
    files,
  };
}
