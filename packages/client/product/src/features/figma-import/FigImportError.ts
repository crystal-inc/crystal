import type { ImportFailureCode } from '@repo/api-contracts';
import { messageForCode } from '@/shared/messageForCode';

export type FigImportErrorCode =
  | 'invalid-format'
  | 'invalid-archive'
  | 'invalid-compression'
  | 'missing-canvas'
  | 'missing-document'
  | 'no-pages'
  | 'invalid-hierarchy'
  | 'invalid-layout'
  | 'invalid-design'
  | 'limit-exceeded'
  | 'figma-unreadable'
  | 'figma-too-large'
  | 'figma-limit'
  | 'figma-link'
  | 'figma-no-access'
  | 'figma-disconnected'
  | 'figma-unavailable'
  | 'figma-copy-unreadable'
  | 'figma-copy-too-large';
const MESSAGES = {
  'invalid-format': 'This .fig file uses an unsupported format.',
  'invalid-archive': 'This .fig file is incomplete or damaged.',
  'invalid-compression': 'This .fig file contains damaged compressed data.',
  'missing-canvas': 'This .fig file does not contain canvas data.',
  'missing-document': 'This .fig file does not contain a design document.',
  'no-pages': 'This .fig file has no pages to import.',
  'invalid-hierarchy': 'This .fig file has an invalid layer hierarchy.',
  'invalid-layout': 'This .fig file contains invalid Auto Layout values.',
  'invalid-design': 'This .fig file contains invalid design data.',
  'limit-exceeded':
    'This .fig file is too large or compressed too heavily. Try exporting fewer pages.',
  'figma-unreadable': 'This Figma file could not be read.',
  'figma-too-large':
    'This Figma file is too large. Copy a link to one page or frame, or import it as a .fig file.',
  'figma-limit':
    'Your Figma plan allows no more file reads now. Try again later, or import the file as .fig.',
  'figma-link': 'This is not a link to a Figma design file.',
  'figma-no-access': 'Your Figma account cannot open this file.',
  'figma-disconnected': 'Connect Figma again to import this file.',
  'figma-unavailable': 'Figma cannot be reached now. Please try again.',
  'figma-copy-unreadable': 'These Figma layers could not be read.',
  'figma-copy-too-large':
    'This is too much to paste at once. Copy fewer frames, or import the file as .fig.',
} satisfies Record<FigImportErrorCode, string>;
/** What each counts as in analytics, when not as a design that cannot be read. */
const FAILURES: Partial<Record<FigImportErrorCode, ImportFailureCode>> = {
  'limit-exceeded': 'too-large',
  'figma-too-large': 'too-large',
  'figma-copy-too-large': 'too-large',
  'figma-limit': 'capture-failed',
  'figma-link': 'capture-failed',
  'figma-no-access': 'capture-failed',
  'figma-disconnected': 'capture-failed',
  'figma-unavailable': 'capture-failed',
};

/** Stable failure category and owned user copy, separate from parser diagnostics. */
export class FigImportError extends Error {
  readonly userMessage: string;
  readonly code: FigImportErrorCode;
  readonly failure: ImportFailureCode;
  constructor(
    code: FigImportErrorCode,
    diagnostic: string,
    options?: ErrorOptions,
  ) {
    super(diagnostic, options);
    this.name = 'FigImportError';
    this.code = code;
    this.failure = FAILURES[code] ?? 'invalid-page';
    this.userMessage = messageForCode(
      MESSAGES,
      code,
      'Could not import this file. Please try again.',
    );
  }
}
