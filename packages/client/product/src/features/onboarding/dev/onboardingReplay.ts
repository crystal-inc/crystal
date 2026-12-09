import { useSyncExternalStore } from 'react';

/**
 * Development only: run the onboarding again on an account that already finished it, without
 * touching the server. A replay is local — its answers are never written and finishing it only
 * ends the replay. "Always" persists in this device's storage and starts a replay on every launch.
 */
export interface OnboardingReplay {
  /** A replay is running; `generation` changes for every new one, so each starts fresh. */
  readonly active: boolean;
  readonly generation: number;
  readonly always: boolean;
}

const ALWAYS_KEY = 'crystal:dev:onboarding-replay-always';
const INACTIVE: OnboardingReplay = {
  active: false,
  generation: 0,
  always: false,
};

function readAlways(): boolean {
  try {
    return window.localStorage.getItem(ALWAYS_KEY) === '1';
  } catch {
    return false;
  }
}

let state: OnboardingReplay = INACTIVE;
let initialized = false;
const listeners = new Set<() => void>();

function ensureInitialized(): void {
  if (initialized || !import.meta.env.DEV || typeof window === 'undefined')
    return;
  initialized = true;
  const always = readAlways();
  state = { active: always, generation: always ? 1 : 0, always };
}

function publish(next: OnboardingReplay): void {
  state = next;
  for (const listener of [...listeners]) listener();
}

function subscribe(listener: () => void): () => void {
  if (!import.meta.env.DEV) return () => undefined;
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function snapshot(): OnboardingReplay {
  ensureInitialized();
  return state;
}

export function useOnboardingReplay(): OnboardingReplay {
  return useSyncExternalStore(subscribe, snapshot, () => INACTIVE);
}

export function replayOnboarding(): void {
  if (!import.meta.env.DEV) return;
  ensureInitialized();
  publish({ ...state, active: true, generation: state.generation + 1 });
}

export function endOnboardingReplay(): void {
  ensureInitialized();
  if (state.active) publish({ ...state, active: false });
}

export function setAlwaysReplayOnboarding(always: boolean): void {
  if (!import.meta.env.DEV) return;
  ensureInitialized();
  try {
    if (always) window.localStorage.setItem(ALWAYS_KEY, '1');
    else window.localStorage.removeItem(ALWAYS_KEY);
  } catch {
    // Storage blocked: the switch still holds for this page load.
  }
  publish({ ...state, always });
}
