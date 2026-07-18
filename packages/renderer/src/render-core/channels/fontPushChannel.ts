// packages/renderer/src/render-core/channels/fontPushChannel.ts
//
// The FONT registration push channel for `RenderCoreCanvasEngine`. Font bytes
// travel on their OWN channel (not the scene delta), so every loaded face is
// pushed into render-core under the LIVE serializer's wire fontId, then kept in
// sync as more faces load. Closes over a LIVE serializer getter (not a snapshot)
// so a page-switch that re-points the serializer keeps pushing under the current
// interned-id space.
import type { DeltaSerializerV2 } from '../delta/DeltaSerializerV2';
import type { RenderCoreHost } from '../RenderCoreHost';
import { onFontRegistered, getAllRegistered } from '../../shapes/text/harfbuzzjs/fontRegistry';

/** The engine state the font push channel reads — all LIVE getters, no snapshots. */
export interface FontPushChannelDeps {
  /** The render-core handle (or `null` before init / after destroy). */
  getCore(): RenderCoreHost | null;
  /** The active page's delta serializer (or `null` before bind / after destroy). */
  getSerializer(): DeltaSerializerV2 | null;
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
export function createFontPushChannel(deps: FontPushChannelDeps): FontPushChannel {
  /** Push one font face's bytes under `serializer`'s wire fontId. */
  const pushFont = (
    serializer: DeltaSerializerV2,
    entry: { family: string; weight: number; italic: boolean; buffer: ArrayBuffer },
  ): void => {
    const core = deps.getCore();
    if (!core) return;
    const id = serializer.resolveFontId(entry.family, entry.weight, entry.italic);
    core.registerFont(id, new Uint8Array(entry.buffer), {
      weight: entry.weight,
      italic: entry.italic,
    });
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
      });
    },
  };
}
