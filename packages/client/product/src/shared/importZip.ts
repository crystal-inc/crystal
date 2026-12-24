import type JSZip from 'jszip';
import type { JSZipObject } from 'jszip';
import { Inflate } from 'pako';

export interface ImportZipLimits {
  readonly maxInputBytes: number;
  readonly maxEntries: number;
  readonly maxEntryExpandedBytes: number;
  readonly maxTotalExpandedBytes: number;
  readonly maxCompressionRatio: number;
}

type ErrorFactory = (detail: string) => Error;

interface LoadedCompressedEntry {
  readonly compressedSize: number;
  readonly uncompressedSize: number;
  readonly compressedContent: Uint8Array | ArrayBuffer | string;
  readonly compression: { readonly magic: string };
}

function loadedCompressedEntry(
  entry: JSZipObject,
  importError: ErrorFactory,
): LoadedCompressedEntry {
  const data = (entry as unknown as { _data?: unknown })._data;
  // JSZip normalizes zero-length files to a resolved empty STORE payload.
  if (data instanceof Promise && entry.options.compression === 'STORE') {
    return {
      compressedSize: 0,
      uncompressedSize: 0,
      compressedContent: new Uint8Array(0),
      compression: { magic: '\x00\x00' },
    };
  }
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

/** Charge every entry before inflation, including unused images. A lying
 * directory must never cause us to allocate beyond its advertised sizes. */
export function openImportZip(
  zip: JSZip,
  limits: ImportZipLimits,
  importError: ErrorFactory,
  budgetError: ErrorFactory,
) {
  const entries = Object.values(zip.files);
  if (entries.length > limits.maxEntries)
    throw budgetError('too many ZIP entries');
  let expandedBytes = 0;
  for (const entry of entries) {
    if (entry.dir) continue;
    if (
      entry.name.startsWith('/') ||
      entry.name.includes('\\') ||
      entry.name.split('/').includes('..')
    )
      throw importError('unsafe archive path');
    const { compressedSize, uncompressedSize } = loadedCompressedEntry(
      entry,
      importError,
    );
    if (
      !Number.isSafeInteger(uncompressedSize) ||
      uncompressedSize < 0 ||
      !Number.isSafeInteger(compressedSize) ||
      compressedSize < 0
    )
      throw importError('invalid ZIP entry size');
    if (uncompressedSize > limits.maxEntryExpandedBytes)
      throw budgetError('entry exceeds the expanded-size limit');
    expandedBytes += uncompressedSize;
    if (expandedBytes > limits.maxTotalExpandedBytes)
      throw budgetError('ZIP expanded-size total exceeds the limit');
    if (uncompressedSize > compressedSize * limits.maxCompressionRatio)
      throw budgetError('entry exceeds the compression-ratio limit');
  }
  function read(entry: JSZipObject): Uint8Array {
    const data = loadedCompressedEntry(entry, importError);
    const input = bytesOf(data.compressedContent);
    if (input.length !== data.compressedSize)
      throw importError('compressed-size mismatch');
    if (data.compression.magic === '\x00\x00') {
      if (input.length !== data.uncompressedSize)
        throw importError('expanded-size mismatch');
      return input;
    }
    if (data.compression.magic !== '\x08\x00')
      throw importError('unsupported ZIP compression');
    const inflater = new Inflate({ raw: true, chunkSize: 64 * 1024 });
    const output = new Uint8Array(data.uncompressedSize);
    let at = 0;
    let endStatus: number | undefined;
    inflater.onData = (chunk) => {
      const part = bytesOf(chunk);
      if (at + part.length > output.length) {
        if (
          at + part.length > limits.maxEntryExpandedBytes ||
          expandedBytes - output.length + at + part.length >
            limits.maxTotalExpandedBytes
        )
          throw budgetError('entry exceeds the expanded-size limit');
        throw importError('expanded-size mismatch');
      }
      output.set(part, at);
      at += part.length;
    };
    inflater.onEnd = (status) => {
      endStatus = status;
    };
    inflater.push(input, true);
    if (inflater.err !== 0 || endStatus !== 0 || at !== output.length)
      throw importError('invalid deflate data or expanded-size mismatch');
    return output;
  }
  return { read, expandedBytes };
}
