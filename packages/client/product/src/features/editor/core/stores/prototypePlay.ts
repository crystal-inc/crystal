import { create } from 'zustand';
import type { PrototypeHotspot } from '../prototype/prototypeHotspots';

/** What the player HUD and the hotspot layer show of the running play. */
export interface PrototypePlaying {
  /** The flow start being played; a flow switch names another. */
  readonly flowStartId: string;
  readonly flowName: string;
  /** The screen on show, and its name. */
  readonly screenId: string;
  readonly screenName: string;
  /** Screens deep from the flow start: 1 on the start. */
  readonly step: number;
  readonly canGoBack: boolean;
  /** Where a click does something, in world space; empty mid-transition. */
  readonly hotspots: readonly PrototypeHotspot[];
}

/**
 * Whether a prototype is being played on the main canvas, and what the player
 * HUD shows. Per-view and transient: playing is "what I'm doing in my tab",
 * never document state. The running session itself lives with its owner
 * (`core/prototype/prototypePlayback`), which is the only writer here.
 */
export interface PrototypePlayState {
  readonly playing: PrototypePlaying | null;
  /**
   * Bumped by a click that nothing answered: each value is one flash of the
   * hotspots. Only its changes mean anything.
   */
  readonly hotspotFlash: number;
  /** Hotspots outlined for as long as the player is on (H). */
  readonly hotspotsShown: boolean;
  setPlaying(playing: PrototypePlaying | null): void;
  flashHotspots(): void;
  setHotspotsShown(shown: boolean): void;
}

export const usePrototypePlayStore = create<PrototypePlayState>((set) => ({
  playing: null,
  hotspotFlash: 0,
  hotspotsShown: false,
  // A play that ends forgets its flashes, so the next one starts unlit.
  setPlaying: (playing) =>
    set(playing ? { playing } : { playing, hotspotFlash: 0 }),
  flashHotspots: () =>
    set((state) => ({ hotspotFlash: state.hotspotFlash + 1 })),
  setHotspotsShown: (hotspotsShown) => set({ hotspotsShown }),
}));
