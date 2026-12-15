import {
  privacySettings,
  sharingChoices,
} from '@/features/analytics-privacy/analyticsPrivacy';
import type { OnboardingSessionValue } from './OnboardingSession';

/**
 * Answers the usage-data step: the choice goes through the same consent update as Settings,
 * then the flow moves on. Putting the step off is answering it no.
 */
export function answerShareUsage(
  session: OnboardingSessionValue,
  share: boolean,
): void {
  void privacySettings.update(sharingChoices(share));
  session.next();
}
