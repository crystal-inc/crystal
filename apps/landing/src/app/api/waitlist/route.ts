import { emailSignupRoute } from '../../../server/http/email-signup-route';
import { WaitlistConfigurationError } from '../../../server/waitlist/d1-waitlist-repository';
import { d1WaitlistRepository } from '../../../server/waitlist/d1-waitlist-runtime';
import { subscribeToWaitlist } from '../../../server/waitlist/subscribe-to-waitlist';

export const POST = emailSignupRoute({
  subscribe: (input) => subscribeToWaitlist(input, d1WaitlistRepository),
  isConfigurationError: (error) => error instanceof WaitlistConfigurationError,
  unavailableMessage: 'Waitlist is temporarily unavailable.',
  failureMessage: 'Unable to join the waitlist.',
  failureLog: 'Waitlist persistence failed.',
});
