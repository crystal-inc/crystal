import { emailSignupRoute } from '../../../server/http/email-signup-route';
import { d1NewsletterRepository } from '../../../server/newsletter/d1-newsletter-runtime';
import { NewsletterConfigurationError } from '../../../server/newsletter/d1-newsletter-repository';
import { recordNewsletterOptIn } from '../../../server/newsletter/record-newsletter-opt-in';

export const POST = emailSignupRoute({
  subscribe: (input) =>
    recordNewsletterOptIn(input, 'landing_newsletter', d1NewsletterRepository),
  isConfigurationError: (error) => error instanceof NewsletterConfigurationError,
  unavailableMessage: 'Newsletter signup is temporarily unavailable.',
  failureMessage: 'Unable to subscribe to the newsletter.',
  failureLog: 'Newsletter persistence failed.',
});
