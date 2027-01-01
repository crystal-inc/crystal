import { messageForCode } from '@/shared/messageForCode';

export type HtmlImportErrorCode =
  | 'empty'
  | 'limit-exceeded'
  | 'invalid-design'
  | 'paper-unreadable'
  | 'paper-without-styles'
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
  'paper-unreadable':
    'This is not a design copied from Paper. In Paper, select a frame and choose Copy (⌘C) or Copy as React CSS (⌥R).',
  'paper-without-styles':
    'This code has no styles of its own. In Paper, choose Copy (⌘C) or Copy as React CSS (⌥R), not Tailwind.',
  'paper-empty': 'There is nothing to import in this Paper file.',
  'paper-limit':
    'Paper limit ran out. You can still copy and paste frames from Paper.',
  'paper-no-access': 'Your Paper account cannot open this file.',
  'paper-edit-access':
    'Paper lets Crystal read only files you can edit. Ask for edit access, or duplicate the file in Paper.',
  'paper-disconnected': 'Connect Paper again to import this file.',
  'paper-unavailable': 'Paper cannot be reached now. Please try again.',
} satisfies Record<HtmlImportErrorCode, string>;

/** Stable failure category and owned user copy, separate from parser diagnostics. */
export class HtmlImportError extends Error {
  readonly userMessage: string;
  readonly code: HtmlImportErrorCode;
  constructor(
    code: HtmlImportErrorCode,
    diagnostic: string,
    options?: ErrorOptions,
  ) {
    super(diagnostic, options);
    this.name = 'HtmlImportError';
    this.code = code;
    this.userMessage = messageForCode(
      MESSAGES,
      code,
      'Could not import this design. Please try again.',
    );
  }
}
