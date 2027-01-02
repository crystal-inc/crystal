import type { ImportFailureCode } from '@repo/api-contracts';
import { messageForCode } from '@/shared/messageForCode';

export type PenpotImportErrorCode =
  | 'invalid-design'
  | 'unsupported-format'
  | 'limit-exceeded'
  | 'unsupported-environment';
const MESSAGES = {
  'invalid-design': 'This .penpot file contains invalid design data.',
  'unsupported-format': 'This .penpot file uses an unsupported export format.',
  'limit-exceeded':
    'This .penpot file is too large or compressed too heavily. Try exporting fewer pages.',
  'unsupported-environment':
    'Penpot import is unavailable in this environment. Try again in the desktop app or another browser.',
} satisfies Record<PenpotImportErrorCode, string>;
/** What each counts as in analytics, when not as a design that cannot be read. */
const FAILURES: Partial<Record<PenpotImportErrorCode, ImportFailureCode>> = {
  'limit-exceeded': 'too-large',
};

/** Stable failure category and owned user copy, separate from parser diagnostics. */
export class PenpotImportError extends Error {
  readonly userMessage: string;
  readonly code: PenpotImportErrorCode;
  readonly failure: ImportFailureCode;
  constructor(
    code: PenpotImportErrorCode,
    diagnostic: string,
    options?: ErrorOptions,
  ) {
    super(diagnostic, options);
    this.name = 'PenpotImportError';
    this.code = code;
    this.failure = FAILURES[code] ?? 'invalid-page';
    this.userMessage = messageForCode(
      MESSAGES,
      code,
      'Could not import this file. Please try again.',
    );
  }
}
