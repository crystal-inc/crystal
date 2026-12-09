/**
 * Byte-level primitives of the binary snapshot: a growable writer, a bounds-
 * checked reader, unsigned LEB128 varints up to 2^53 and STRING BLOCKS.
 *
 * A string block stores many strings as ONE UTF-8 blob plus each string's
 * UTF-16 length, so a decoder runs `TextDecoder` once and slices the result,
 * instead of once per string, and each string stores only what it does not
 * share with the one before it. A string that is not well-formed UTF-16 (a lone
 * surrogate, which UTF-8 cannot carry) is stored as raw UTF-16 code units
 * after the blob, so every JS string round-trips exactly.
 */
import { CompactSnapshotError } from './errors';

export class ByteWriter {
  bytes = new Uint8Array(1 << 16);
  length = 0;

  private ensure(extra: number): void {
    const need = this.length + extra;
    if (need <= this.bytes.byteLength) return;
    let size = this.bytes.byteLength * 2;
    while (size < need) size *= 2;
    const next = new Uint8Array(size);
    next.set(this.bytes.subarray(0, this.length));
    this.bytes = next;
  }

  u8(value: number): void {
    this.ensure(1);
    this.bytes[this.length++] = value;
  }

  /** An unsigned integer in `[0, 2^53)`, LEB128. */
  varint(value: number): void {
    this.ensure(8);
    const bytes = this.bytes;
    let at = this.length;
    if (value < 0x1000_0000) {
      while (value >= 0x80) {
        bytes[at++] = (value & 0x7f) | 0x80;
        value >>>= 7;
      }
      bytes[at++] = value;
    } else {
      while (value >= 0x80) {
        bytes[at++] = (value % 0x80) | 0x80;
        value = Math.floor(value / 0x80);
      }
      bytes[at++] = value;
    }
    this.length = at;
  }

  /** A signed integer in `(-2^52, 2^52)`, zigzag then LEB128. */
  zigzag(value: number): void {
    this.varint(value >= 0 ? value * 2 : -value * 2 - 1);
  }

  f64(value: number): void {
    this.ensure(8);
    new DataView(this.bytes.buffer, this.bytes.byteOffset).setFloat64(
      this.length,
      value,
      true,
    );
    this.length += 8;
  }

  raw(bytes: Uint8Array): void {
    this.ensure(bytes.byteLength);
    this.bytes.set(bytes, this.length);
    this.length += bytes.byteLength;
  }

  /** UTF-8 of a WELL-FORMED string. */
  utf8(text: string): number {
    this.ensure(text.length * 3);
    const { written } = ENCODER.encodeInto(
      text,
      this.bytes.subarray(this.length),
    );
    this.length += written;
    return written;
  }

  finish(): Uint8Array {
    return this.bytes.slice(0, this.length);
  }
}

const ENCODER = new TextEncoder();
const DECODER = new TextDecoder('utf-8', { fatal: true });

export class ByteReader {
  at: number;
  readonly bytes: Uint8Array;
  readonly end: number;
  constructor(bytes: Uint8Array, start = 0, end = bytes.byteLength) {
    this.bytes = bytes;
    this.at = start;
    this.end = end;
  }

  fail(what: string): never {
    throw new CompactSnapshotError(`malformed snapshot: ${what}`);
  }

  u8(): number {
    if (this.at >= this.end) this.fail('truncated');
    return this.bytes[this.at++]!;
  }

  varint(): number {
    const bytes = this.bytes;
    let at = this.at;
    let byte = at < this.end ? bytes[at++]! : this.fail('truncated');
    if (byte < 0x80) {
      this.at = at;
      return byte;
    }
    let value = byte & 0x7f;
    let shift = 7;
    // Bitwise while it fits in 28 bits, arithmetic beyond (up to 2^53).
    for (;;) {
      byte = at < this.end ? bytes[at++]! : this.fail('truncated');
      if (shift < 28) value |= (byte & 0x7f) << shift;
      else value += (byte & 0x7f) * 2 ** shift;
      if (byte < 0x80) break;
      shift += 7;
      if (shift > 49) this.fail('varint too long');
    }
    this.at = at;
    if (value > Number.MAX_SAFE_INTEGER) this.fail('varint out of range');
    return value;
  }

  zigzag(): number {
    const value = this.varint();
    return value % 2 === 0 ? value / 2 : -(value + 1) / 2;
  }

  f64(): number {
    if (this.at + 8 > this.end) this.fail('truncated');
    const value = new DataView(
      this.bytes.buffer,
      this.bytes.byteOffset,
    ).getFloat64(this.at, true);
    this.at += 8;
    return value;
  }

  /** `length` bytes as a view of the snapshot buffer. */
  view(length: number): Uint8Array {
    if (length > this.end - this.at) this.fail('truncated');
    const view = this.bytes.subarray(this.at, this.at + length);
    this.at += length;
    return view;
  }
}

/** Whether `text` is well-formed UTF-16 (no lone surrogate). */
function isWellFormed(text: string): boolean {
  if (!/[\uD800-\uDFFF]/.test(text)) return true;
  for (let i = 0; i < text.length; i++) {
    const unit = text.charCodeAt(i);
    if (unit < 0xd800 || unit > 0xdfff) continue;
    if (unit > 0xdbff) return false;
    const next = text.charCodeAt(i + 1);
    if (!(next >= 0xdc00 && next <= 0xdfff)) return false;
    i++;
  }
  return true;
}

/** UTF-16 units `a` and `b` share at the start, never splitting a surrogate pair. */
function sharedPrefix(a: string, b: string): number {
  const max = Math.min(a.length, b.length, 0xffff);
  let n = 0;
  while (n < max && a.charCodeAt(n) === b.charCodeAt(n)) n++;
  if (n > 0 && n < b.length) {
    const last = b.charCodeAt(n - 1);
    if (last >= 0xd800 && last <= 0xdbff) n--;
  }
  return n;
}

/**
 * `count | (prefix | suffixLength·2 + raw)… | utf8 blob length | utf8 blob | raw code units`.
 *
 * FRONT-CODED: each string states how many leading UTF-16 units it shares with
 * the string before it and stores only the rest — ids, keys and fractional
 * indices of neighbouring entities share long prefixes.
 */
export function writeStringBlock(
  writer: ByteWriter,
  strings: readonly string[],
): void {
  writer.varint(strings.length);
  const raw: string[] = [];
  const parts: string[] = [];
  let previous = '';
  for (const text of strings) {
    if (isWellFormed(text)) {
      const prefix = sharedPrefix(previous, text);
      writer.varint(prefix);
      writer.varint((text.length - prefix) * 2);
      parts.push(prefix === 0 ? text : text.substring(prefix));
    } else {
      writer.varint(0);
      writer.varint(text.length * 2 + 1);
      raw.push(text);
    }
    previous = text;
  }
  const blob = ENCODER.encode(parts.join(''));
  writer.varint(blob.byteLength);
  writer.raw(blob);
  for (const text of raw) {
    for (let i = 0; i < text.length; i++) {
      const unit = text.charCodeAt(i);
      writer.u8(unit & 0xff);
      writer.u8(unit >>> 8);
    }
  }
}

export function readStringBlock(
  reader: ByteReader,
  maxCount: number,
): string[] {
  const count = reader.varint();
  if (count > maxCount) reader.fail('string count');
  const prefixes = new Array<number>(count);
  const lengths = new Array<number>(count);
  let rawUnits = 0;
  let wellFormedUnits = 0;
  for (let i = 0; i < count; i++) {
    prefixes[i] = reader.varint();
    const entry = reader.varint();
    lengths[i] = entry;
    const length = Math.floor(entry / 2);
    if (entry % 2 === 1) rawUnits += length;
    else wellFormedUnits += length;
  }
  const blobLength = reader.varint();
  let joined: string;
  try {
    joined = DECODER.decode(reader.view(blobLength));
  } catch (error) {
    if (error instanceof CompactSnapshotError) throw error;
    reader.fail('string blob is not UTF-8');
  }
  if (joined.length !== wellFormedUnits) reader.fail('string lengths');
  const rawBytes = reader.view(rawUnits * 2);
  const out = new Array<string>(count);
  let previous = '';
  let at = 0;
  let rawAt = 0;
  for (let i = 0; i < count; i++) {
    const entry = lengths[i]!;
    const length = Math.floor(entry / 2);
    const prefix = prefixes[i]!;
    if (prefix > previous.length) reader.fail('string prefix');
    let text: string;
    if (entry % 2 === 0) {
      const suffix = joined.substring(at, at + length);
      text = prefix === 0 ? suffix : previous.substring(0, prefix) + suffix;
      at += length;
    } else {
      if (prefix !== 0) reader.fail('raw string prefix');
      text = '';
      for (let j = 0; j < length; j++, rawAt += 2)
        text += String.fromCharCode(
          rawBytes[rawAt]! | (rawBytes[rawAt + 1]! << 8),
        );
    }
    out[i] = text;
    previous = text;
  }
  return out;
}
