import { useSyncExternalStore } from 'react';
import { getClientHost } from '@/platform/clientHostRegistry';
import type { McpClientSetupHost } from '@/platform';
import {
  useAgentApps,
  useDeviceAgentSetup,
} from '@/features/agent-apps/queries/useDeviceAgentSetup';
import type { DeviceSetupStatus } from '../core/onboardingFlow';
import { useOnboardingReplay } from '../dev/onboardingReplay';

/** The device's setup as the onboarding needs it. `setup` is present whenever it can run. */
export interface DeviceSetup {
  readonly status: DeviceSetupStatus;
  readonly setup: McpClientSetupHost | null;
  /**
   * A development replay: only what the user actually chooses is recorded, so leaving it never
   * overwrites the device's real choice with "later".
   */
  readonly replay: boolean;
  /** The device's choice is recorded: drop the setup from the flow. */
  readonly settled: () => void;
}

export { DEVICE_SETUP_QUERY_KEY } from '@/features/agent-apps/queries/useDeviceAgentSetup';

/**
 * Whether this device still has to choose how Crystal joins its agent apps. The shell keeps that
 * choice per device (every account on this Mac shares it), so this is one cheap read, no relay.
 * A host without the capability, or one whose read fails, is `unavailable`: the product never
 * waits on it.
 */
export function useDeviceSetup(): DeviceSetup {
  const setup = getClientHost().mcp?.clientSetup ?? null;
  // A replayed onboarding is a first user's whole flow, so it brings the device's setup along.
  const deviceReplay = useDeviceSetupReplay();
  const onboardingReplay = useOnboardingReplay();
  const replay = deviceReplay || onboardingReplay.active;
  const { data, markSettled } = useDeviceAgentSetup(setup);
  const settled = () => {
    endDeviceSetupReplay();
    markSettled();
  };
  const pending =
    setup !== null &&
    (replay || (data?.offered === true && data.choice === null));
  // Looked for as soon as the setup is ahead, while the account's questions are answered, so the
  // step opens on the apps already found (it looks again, quietly, when it opens).
  useAgentApps(setup, { enabled: pending });
  if (!setup)
    return { status: 'unavailable', setup: null, replay: false, settled };
  if (replay) return { status: 'pending', setup, replay: true, settled };
  if (!data || !data.offered)
    return { status: 'unavailable', setup: null, replay: false, settled };
  return {
    status: data.choice === null ? 'pending' : 'done',
    setup,
    replay: false,
    settled,
  };
}

/**
 * Development only: show the device setup again on a device that already chose. Nothing about the
 * replay itself is stored; choosing in it does record that choice, as on a new device.
 */
let replaying = false;
const listeners = new Set<() => void>();

function publish(next: boolean): void {
  replaying = next;
  for (const listener of [...listeners]) listener();
}

function useDeviceSetupReplay(): boolean {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => replaying,
    () => false,
  );
}

export function replayDeviceSetup(): void {
  if (import.meta.env.DEV) publish(true);
}

export function endDeviceSetupReplay(): void {
  if (replaying) publish(false);
}
