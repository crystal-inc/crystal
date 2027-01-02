import type { ImportFailureCode } from '@repo/api-contracts';
import { messageForCode } from '@/shared/messageForCode';

export type HtmlImportErrorCode =
  | 'empty'
  | 'limit-exceeded'
  | 'invalid-design'
  | 'paper-unreadable'
  | 'paper-empty'
  | 'paper-limit'
  | 'paper-no-access'
  | 'paper-edit-access'
  | 'paper-disconnected'
  | 'paper-unavailable';

const MESSAGES = {
  empty: 'There is no design in this HTML.',
  'limit-exceeded': 'This HTML is too large. Try importing a smaller part.',
  'invalid-design': 'This HTML contains invalid design data.',
  'paper-unreadable': 'This Paper design could not be read.',
  'paper-empty': 'There is nothing to import in this Paper file.',
  'paper-limit':
    'Paper limit ran out. You can still copy and paste frames from Paper.',
  'paper-no-access': 'Your Paper account cannot open this file.',
  'paper-edit-access':
    'Paper lets Crystal read only files you can edit. Ask for edit access, or duplicate the file in Paper.',
  'paper-disconnected': 'Connect Paper again to import this file.',
  'paper-unavailable': 'Paper cannot be reached now. Please try again.',
} satisfies Record<HtmlImportErrorCode, string>;
/** What each counts as in analytics, when not as a design that cannot be read. */
const FAILURES: Partial<Record<HtmlImportErrorCode, ImportFailureCode>> = {
  'limit-exceeded': 'too-large',
  'paper-limit': 'capture-failed',
  'paper-no-access': 'capture-failed',
  'paper-edit-access': 'capture-failed',
  'paper-disconnected': 'capture-failed',
  'paper-unavailable': 'capture-failed',
};

/** Stable failure category and owned user copy, separate from parser diagnostics. */
export class HtmlImportError extends Error {
  readonly userMessage: string;
  readonly code: HtmlImportErrorCode;
  readonly failure: ImportFailureCode;
  constructor(
    code: HtmlImportErrorCode,
    diagnostic: string,
    options?: ErrorOptions,
  ) {
    super(diagnostic, options);
    this.name = 'HtmlImportError';
    this.code = code;
    this.failure = FAILURES[code] ?? 'invalid-page';
    this.userMessage = messageForCode(
      MESSAGES,
      code,
      'Could not import this design. Please try again.',
    );
  }
}
