import { readFileSync } from 'node:fs';

export const WOFF2_URL = new URL(
  '../fixtures/fonts/Inter-Regular.woff2',
  import.meta.url,
);
/** Inter's variable face (`opsz` + `wght`): the same font the WOFF2 fixture encodes. */
export const VARIABLE_TTF_URL = new URL(
  '../fixtures/fonts/InterVariable.ttf',
  import.meta.url,
);

export function fontFixture(url: URL): Uint8Array {
  return new Uint8Array(readFileSync(url));
}

/** One table's bytes out of an sfnt, by tag. */
export function table(bytes: Uint8Array, tag: string): Uint8Array {
  const data = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  for (let index = 0; index < data.getUint16(4); index++) {
    const entry = 12 + index * 16;
    if (String.fromCharCode(...bytes.subarray(entry, entry + 4)) === tag) {
      const offset = data.getUint32(entry + 8);
      return bytes.slice(offset, offset + data.getUint32(entry + 12));
    }
  }
  throw new Error(`Missing font table ${tag}`);
}

/** The same sfnt with only the named tables. */
export function withTables(bytes: Uint8Array, tags: string[]): Uint8Array {
  const tables = tags.map((tag) => ({ tag, data: table(bytes, tag) }));
  const padded = (length: number) => (length + 3) & ~3;
  let offset = 12 + tables.length * 16;
  const out = new Uint8Array(
    offset + tables.reduce((sum, { data }) => sum + padded(data.length), 0),
  );
  const view = new DataView(out.buffer);
  out.set(bytes.subarray(0, 4));
  view.setUint16(4, tables.length);
  tables.forEach(({ tag, data }, index) => {
    const entry = 12 + index * 16;
    out.set(new TextEncoder().encode(tag), entry);
    view.setUint32(entry + 8, offset);
    view.setUint32(entry + 12, data.length);
    out.set(data, offset);
    offset += padded(data.length);
  });
  return out;
}
