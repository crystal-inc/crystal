// packages/renderer/src/render-core/channels/fontPushChannel.ts
//
// The FONT registration push channel for `RenderCoreCanvasEngine`. Font bytes
// travel on their OWN channel (not the scene delta), so every loaded face is
// pushed into render-core under the LIVE serializer's wire fontId, then kept in
// sync as more faces load. Closes over a LIVE serializer getter (not a snapshot)
// so a page-switch that re-points the serializer keeps pushing under the current
// interned-id space.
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
  /** Push every currently-registered face under the live serializer's ids. */
  pushAll(): void;
  /**
   * Push every already-loaded face now, then keep pushing as more faces load.
   * Returns a disposer detaching the `onFontRegistered` listener.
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
  /** Push one font face's bytes under `serializer`'s wire fontId. */
  const pushFont = (
    serializer: DeltaSerializerV2,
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
    core.registerFont(familyId, faceId, new Uint8Array(entry.buffer), {
      weight: entry.weight,
      italic: entry.italic,
      ...(entry.isFallback ? { isFallback: true } : {}),
    });
    deps.onFontPushed?.();
  };

  /** Push every face currently in the font registry under `serializer`'s ids. */
  const pushAllFonts = (serializer: DeltaSerializerV2): void => {
    for (const entry of getAllRegistered()) pushFont(serializer, entry);
  };

  return {
    pushAll(): void {
      const serializer = deps.getSerializer();
      if (!serializer) return;
      pushAllFonts(serializer);
    },
    install(): () => void {
      // Push EVERY already-loaded face now (factored so the GL-restore re-push
      // can reuse it — the fresh RenderState has an empty font pool).
      const serializer = deps.getSerializer();
      if (serializer) pushAllFonts(serializer);
      return onFontRegistered((entry) => {
        const live = deps.getSerializer();
        if (!live) return;
        pushFont(live, entry);
        // A scene delta may already have painted this span with the fallback
        // face. Font bytes arrive on a separate channel, so their registration
        // does not dirty any scene node by itself. Hand the exact ready tuple
        // to the graph binding after it is resident in render-core.
        deps.fontReady?.(entry);
      }, deps.usesFont);
    },
  };
}
