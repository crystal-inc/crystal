/**
 * The runtime's UTF-8: an arithmetic byte count, and codecs constructed on first
 * use for the few callers that genuinely produce or consume bytes.
 *
 * A plugin's main thread is NOT a browser. Figma's exposes neither
 * `TextEncoder` nor `TextDecoder`, so constructing either at module scope threw
 * `ReferenceError: 'TextEncoder' is not defined` on import — before a single
 * line of plugin code ran — for every plugin this SDK builds. Observed in Figma
 * Desktop. A `new` expression is a side effect no bundler can prove pure, so a
 * module-scope codec is neither tree-shaken away nor deferred: it ships, and it
 * runs, in every host the module reaches.
 *
 * Constructing lazily keeps importing a module free of side effects. Two things
 * follow: a host that never calls these paths never constructs a codec, and a
 * bundler can drop the modules that host does not reach. The hosts that do use
 * them — Crystal's host, the browser sandbox — pay one construction each.
 *
 * Lazy is not enough on its own, though: a codec that is only DEFERRED still
 * throws the first time a runtime without one reaches it. So a caller that only
 * needs a byte COUNT uses {@link utf8ByteLength} and needs no codec at all. That
 * is what takes the Figma artifact to zero constructions rather than one.
 *
 * Both codecs are stateless across non-streaming calls, so one shared instance
 * per kind is safe.
 *
 * Every hand-written module under `src/` routes through here. The one exception
 * is `web/generated/quickjsGuestLoader.ts`, which is generated WASM glue and is
 * not edited by hand; it builds its codecs inside `loadQuickJsGuest`, and that
 * function only ever runs in the browser host or a Worker.
 */

/**
 * UTF-8 byte length, COMPUTED rather than measured with a codec.
 *
 * Most callers here only want to know how big a string would be — a key, a path,
 * an id, a quota. Producing the bytes to find that out needs a `TextEncoder` the
 * caller's runtime may not have, and `pluginData/contract.ts` proves the case is
 * real: a Figma plugin writing plugin data runs this ON its main thread, so a
 * lazily-constructed codec would only move the `ReferenceError` from import to
 * first write. Arithmetic needs no runtime support at all.
 *
 * Counting is exact, including the two cases worth stating: a surrogate PAIR is
 * one code point and four bytes, and a LONE surrogate is what `TextEncoder`
 * substitutes with U+FFFD, which is three. A test pins every case against the
 * real `TextEncoder` so the two can never drift.
 */
export function utf8ByteLength(text: string): number {
  let bytes = 0;
  for (let index = 0; index < text.length; index += 1) {
    const code = text.charCodeAt(index);
    if (code < 0x80) {
      bytes += 1;
    } else if (code < 0x800) {
      bytes += 2;
    } else if (code >= 0xd800 && code <= 0xdbff) {
      const low = text.charCodeAt(index + 1);
      const paired = low >= 0xdc00 && low <= 0xdfff;
      bytes += paired ? 4 : 3;
      if (paired) index += 1;
    } else {
      bytes += 3;
    }
  }
  return bytes;
}

let encoder: TextEncoder | undefined;
let strictDecoder: TextDecoder | undefined;

/** The shared UTF-8 encoder. Constructed on first use. */
export function utf8Encoder(): TextEncoder {
  return (encoder ??= new TextEncoder());
}

/** The shared UTF-8 decoder. Constructed on first use; THROWS on malformed input. */
export function strictUtf8Decoder(): TextDecoder {
  return (strictDecoder ??= new TextDecoder('utf-8', { fatal: true }));
}
