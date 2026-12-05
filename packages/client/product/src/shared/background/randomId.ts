// The alphabet and length the applications' id generator (`nanoid`) uses, so
// ids minted in a worker look like the editor's own.
const ALPHABET =
  'useandom-26T198340PX75pxJACKVERYMINDBUSHWOLF_GQZbfghjklqvwyzrict';
const LENGTH = 21;

/** A random 21-character URL-safe id (126 bits). */
export function randomId(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(LENGTH));
  let id = '';
  for (const byte of bytes) id += ALPHABET[byte & 63];
  return id;
}
