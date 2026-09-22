import { useSyncExternalStore } from 'react';
import type {
  DesignRunSessionStateV2,
  DesignRunSessionV2,
} from '../runtime/designRunSession';

/** Subscription-only React binding; application composition owns the durable session. */
export function useDesignRun(
  session: DesignRunSessionV2,
): DesignRunSessionStateV2 {
  return useSyncExternalStore(
    session.subscribe,
    session.getState,
    session.getState,
  );
}
