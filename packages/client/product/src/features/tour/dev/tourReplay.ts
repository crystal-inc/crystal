import { useSyncExternalStore } from 'react';

/**
 * Development only: run a tour again on an account that has seen it, without touching the
 * server. A replay is local: finishing or skipping it only ends the replay.
 */
export interface TourReplay {
  /** A replay is running; `generation` changes for every new one, so each starts fresh. */
  readonly active: boolean;
  readonly generation: number;
  /** The intro, or one release of the main track. */
  readonly release: 'intro' | number;
}

const INACTIVE: TourReplay = { active: false, generation: 0, release: 'intro' };
let state: TourReplay = INACTIVE;
const listeners = new Set<() => void>();

function publish(next: TourReplay): void {
  state = next;
  for (const listener of [...listeners]) listener();
}

function subscribe(listener: () => void): () => void {
  if (!import.meta.env.DEV) return () => undefined;
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function useTourReplay(): TourReplay {
  return useSyncExternalStore(
    subscribe,
    () => state,
    () => INACTIVE,
  );
}

export function replayTour(release: TourReplay['release']): void {
  if (!import.meta.env.DEV) return;
  publish({ active: true, generation: state.generation + 1, release });
}

export function endTourReplay(): void {
  if (state.active) publish({ ...state, active: false });
}
