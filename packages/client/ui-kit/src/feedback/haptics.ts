/**
 * What a gesture wants the user to feel, not how a device produces it:
 * - `tick`: the value moved one step, a light texture under continuous motion;
 * - `detent`: the value reached a meaningful stop, such as 90° on a rotation;
 * - `limit`: the value hit the end of its range and will move no further.
 */
export type HapticFeedback = 'tick' | 'detent' | 'limit';

export type HapticPerformer = (feedback: HapticFeedback) => void;

let performer: HapticPerformer | null = null;

/**
 * Install the host's haptic output. Components only ask for feedback; a host
 * without haptics installs nothing and every request is silently dropped.
 * Returns the uninstall, which only removes this performer.
 */
export function installHapticPerformer(next: HapticPerformer): () => void {
  performer = next;
  return () => {
    if (performer === next) performer = null;
  };
}

export function performHaptic(feedback: HapticFeedback): void {
  performer?.(feedback);
}
