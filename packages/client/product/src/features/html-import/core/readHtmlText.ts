/** How far into a file browsers look for the encoding it names. */
const DECLARATION_BYTES = 1024;

/**
 * The text of an HTML file, decoded as a browser would: by its byte order mark, then by the
 * encoding its `<meta>` names, then as UTF-8.
 */
export async function readHtmlText(file: File): Promise<string> {
  const bytes = new Uint8Array(await file.arrayBuffer());
  return new TextDecoder(encodingOf(bytes)).decode(bytes);
}

function encodingOf(bytes: Uint8Array): string {
  const [first, second] = bytes;
  if (first === 0xff && second === 0xfe) return 'utf-16le';
  if (first === 0xfe && second === 0xff) return 'utf-16be';
  if (first === 0xef && second === 0xbb && bytes[2] === 0xbf) return 'utf-8';
  const start = new TextDecoder('latin1').decode(
    bytes.subarray(0, DECLARATION_BYTES),
  );
  const named = /<meta\b[^>]*?\bcharset\s*=\s*["']?\s*([\w:.-]+)/i.exec(
    start,
  )?.[1];
  // Read as single bytes, so it cannot be what it then names.
  if (!named || /^utf-16/i.test(named)) return 'utf-8';
  try {
    return new TextDecoder(named).encoding;
  } catch {
    return 'utf-8';
  }
}
