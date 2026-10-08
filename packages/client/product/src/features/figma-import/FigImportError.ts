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
  | 'limit-exceeded';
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
} satisfies Record<FigImportErrorCode, string>;

/** Stable failure category and owned user copy, separate from parser diagnostics. */
export class FigImportError extends Error {
  readonly userMessage: string;
  readonly code: FigImportErrorCode;
  constructor(
    code: FigImportErrorCode,
    diagnostic: string,
    options?: ErrorOptions,
  ) {
    super(diagnostic, options);
    this.name = 'FigImportError';
    this.code = code;
    this.userMessage = messageForCode(
      MESSAGES,
      code,
      'Could not import this file. Please try again.',
    );
  }
}
