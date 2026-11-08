// packages/renderer/src/render-core/channels/fontPushChannel.ts
//
// The FONT registration push channel for `RenderCoreCanvasEngine`. Font bytes
// travel on their OWN channel (not the scene delta), so every loaded face is
// pushed into render-core under the binding's wire fontId (`WireFontIds`, shared
// by every page's serializer), then kept in sync as more faces load. A face is
// pushed once per render-core: a page switch finds every face already resident.
//
// This is also the only call site of `core.registerFont`.
// — nothing else in the package pushes font bytes into render-core. That makes
// `pushFont` the single choke point at which render-core's answer to "what does
// this face measure?" can change, which is exactly the moment a consumer that
// measured before this call may now be holding a stale answer. `onFontPushed`
// fires there, unconditionally, for every path that reaches `pushFont`
// (`install()`'s ongoing listener AND the `pushAll()` bulk re-push), so a future
// font-registration path is invalidation-safe by construction rather than by a
// counter some new call site has to remember to bump.
import type { DeltaSerializerV2 } from '../delta/DeltaSerializerV2';
import type { RenderCoreHost } from '../RenderCoreHost';
import {
  onFontRegistered,
  getAllRegistered,
  type RegisteredFont,
} from '../../shapes/text/harfbuzzjs/fontRegistry';

/** The engine state the font push channel reads — all LIVE getters, no snapshots. */
export interface FontPushChannelDeps {
  /** The render-core handle (or `null` before init / after destroy). */
  getCore(): RenderCoreHost | null;
  /** The active page's delta serializer (or `null` before bind / after destroy). */
  getSerializer(): DeltaSerializerV2 | null;
  /** Invalidate the exact text dependencies after the bytes land. */
  fontReady?(entry: RegisteredFont): void;
  /** Live graph dependency query; detached by the channel disposer. */
  usesFont?(entry: RegisteredFont): boolean;
  /**
   * Called every time a font's bytes are (re)pushed into render-core's font
   * table — i.e. every time `core.registerFont` runs. A caller that measured
   * text before this moment may have measured against a fallback face; this is
   * the choke point where that answer becomes knowably stale. Optional so
   * existing deps literals that have nothing to invalidate need not supply it.
   */
  onFontPushed?(): void;
}

export interface FontPushChannel {
  /**
   * Push every currently-registered face under the live serializer's ids,
   * whether or not render-core already holds it — for a render-core whose font
   * table was lost (context restore).
   */
  pushAll(): void;
  /**
   * Push every loaded face render-core does not already hold under the same id,
   * then keep pushing as more faces load. Returns a disposer detaching the
   * `onFontRegistered` listener.
   */
  install(): () => void;
}

/**
 * Build the font push channel over `deps`. Without it, every text span resolves
 * to render-core's fallback face (the scheme is numeric — a span never resolves
 * to the bundled-Inter literal aliases).
 */
export function createFontPushChannel(
  deps: FontPushChannelDeps,
): FontPushChannel {
  /**
   * The bytes each render-core holds per physical face id. Render-core keeps
   * its font table for the life of its context, and the ids are the binding's
   * (see `WireFontIds`), so re-binding a page must not push them again: every
   * push invalidates every text measurement taken so far. Weakly keyed by the
   * core it describes, so a replaced core starts with nothing resident.
   */
  const resident = new WeakMap<RenderCoreHost, Map<number, ArrayBuffer>>();

  /** Push one font face's bytes under `serializer`'s wire fontId. */
  const pushFont = (
    serializer: Pick<DeltaSerializerV2, 'resolveFontId' | 'resolveFontFaceId'>,
    force: boolean,
    entry: {
      family: string;
      weight: number;
      italic: boolean;
      buffer: ArrayBuffer;
      subsetTag?: string;
      isFallback?: boolean;
    },
  ): void => {
    const core = deps.getCore();
    if (!core) return;
    const familyId = serializer.resolveFontId(
      entry.family,
      entry.weight,
      entry.italic,
    );
    const faceId = serializer.resolveFontFaceId(
      entry.family,
      entry.weight,
      entry.italic,
      entry.subsetTag,
    );
    let held = resident.get(core);
    if (!held) {
      held = new Map();
      resident.set(core, held);
    }
    if (!force && held.get(faceId) === entry.buffer) return;
    held.set(faceId, entry.buffer);
    core.registerFont(familyId, faceId, new Uint8Array(entry.buffer), {
      weight: entry.weight,
      italic: entry.italic,
      ...(entry.isFallback ? { isFallback: true } : {}),
    });
    deps.onFontPushed?.();
  };

  /** Push every face currently in the font registry under `serializer`'s ids. */
  const pushAllFonts = (
    serializer: DeltaSerializerV2,
    force: boolean,
  ): void => {
    for (const entry of getAllRegistered()) pushFont(serializer, force, entry);
  };

  return {
    pushAll(): void {
      const serializer = deps.getSerializer();
      if (!serializer) return;
      pushAllFonts(serializer, true);
    },
    install(): () => void {
      // Push every already-loaded face render-core does not hold yet. A page
      // switch re-installs with every face already resident and pushes nothing.
      const serializer = deps.getSerializer();
      if (serializer) pushAllFonts(serializer, false);
      return onFontRegistered((entry) => {
        const live = deps.getSerializer();
        if (!live) return;
        pushFont(live, false, entry);
        // A scene delta may already have painted this span with the fallback
        // face. Font bytes arrive on a separate channel, so their registration
        // does not dirty any scene node by itself. Hand the exact ready tuple
        // to the graph binding after it is resident in render-core.
        deps.fontReady?.(entry);
      }, deps.usesFont);
    },
  };
}
