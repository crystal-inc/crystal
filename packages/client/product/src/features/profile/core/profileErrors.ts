import { messageForCode } from '@/shared/messageForCode';
import { ORPCError } from '@orpc/client';

const GENERAL = "Couldn't save your changes. Try again.";

/**
 * The server refuses a locale or timezone that fits the contract's shape but names nothing real
 * with one code, `PROFILE_INVALID`, and says WHICH field in the message. The message is read here
 * so the person is sent to the field that is wrong instead of retyping the whole form.
 */
const INVALID_FIELD: Readonly<Record<string, string>> = Object.freeze({
  PROFILE_LOCALE_INVALID:
    'That locale is not a language tag, such as en-GB or pl-PL.',
  PROFILE_TIMEZONE_INVALID:
    'That timezone is not known, such as Europe/Warsaw or UTC.',
});

export function profileSaveErrorMessage(error: unknown): string {
  if (error instanceof ORPCError && error.code === 'PROFILE_INVALID') {
    return messageForCode(INVALID_FIELD, error.message, GENERAL);
  }
  return GENERAL;
}
