// Carries the ambient wawoff2 types into every consumer's program, not only this package's.
// eslint-disable-next-line @typescript-eslint/triple-slash-reference
/// <reference path="./wawoff2.d.ts" />
import decompress from 'wawoff2/decompress.js';

/** Settles once every font asked for so far has been decoded and copied out. */
let turn: Promise<unknown> = Promise.resolve();

/**
 * WOFF2 → TrueType/OpenType, as bytes the caller owns.
 *
 * wawoff2 has one memory per process or worker and answers with a view into it, at a place it
 * has already released: the next font it decodes is written over the last one. So fonts are
 * decoded in turn, each copied out before the next begins. A copy made by the caller would come
 * too late: another font waiting for the decoder runs before the caller has its answer.
 */
export function decodeWoff2(bytes: Uint8Array): Promise<Uint8Array> {
  const decoded = turn
    .then(() => decompress(bytes))
    .then((view) => view.slice());
  // Settles empty either way: the last font's bytes are the caller's to keep or let go.
  turn = decoded.then(
    () => undefined,
    () => undefined,
  );
  return decoded;
}
