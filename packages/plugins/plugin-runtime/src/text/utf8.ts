/**
 * The runtime's UTF-8 codecs, constructed on first use.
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
 * Both codecs are stateless across non-streaming calls, so one shared instance
 * per kind is safe.
 *
 * Every hand-written module under `src/` routes through here. The one exception
 * is `web/generated/quickjsGuestLoader.ts`, which is generated WASM glue and is
 * not edited by hand; it builds its codecs inside `loadQuickJsGuest`, and that
 * function only ever runs in the browser host or a Worker.
 */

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
