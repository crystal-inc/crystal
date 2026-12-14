import { useMountEffect } from '@repo/shared/react';
import { NUDGES } from './nudges';
import { presentNudges } from './presentNudges';

/**
 * Shows the app's nudges (`NUDGES`) as they fall due. Mounted beside the update notice, past
 * sign-in and onboarding; held while the tour runs. Renders nothing itself.
 */
export function AppNudges() {
  useMountEffect(() => presentNudges(NUDGES, { now: Date.now }));
  return null;
}
