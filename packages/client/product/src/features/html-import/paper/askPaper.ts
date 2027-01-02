import { createDesignToolAsk } from '@/features/design-connections/askDesignTool';
import { HtmlImportError, type HtmlImportErrorCode } from '../HtmlImportError';

const ERRORS: Readonly<Record<string, HtmlImportErrorCode>> = {
  DESIGN_TOOL_LIMIT_REACHED: 'paper-limit',
  DESIGN_FILE_NO_ACCESS: 'paper-no-access',
  DESIGN_FILE_LINK_INVALID: 'paper-no-access',
  DESIGN_FILE_EDIT_ACCESS_REQUIRED: 'paper-edit-access',
  DESIGN_FILE_TOO_LARGE: 'limit-exceeded',
  DESIGN_TOOL_NOT_CONNECTED: 'paper-disconnected',
  DESIGN_TOOL_UNAVAILABLE: 'paper-unavailable',
  DESIGN_IMPORT_BUSY: 'paper-unavailable',
};

/** Paper takes seconds to answer; more at a time the server refuses. */
export const askPaper = createDesignToolAsk({
  atOnce: 6,
  errors: ERRORS,
  unavailable: 'paper-unavailable',
  isImportError: (error) => error instanceof HtmlImportError,
  importError: (code, cause) =>
    new HtmlImportError(code, String(cause), { cause }),
});
