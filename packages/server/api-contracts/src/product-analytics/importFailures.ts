/**
 * Why an import failed, as product analytics counts it. Each importer maps its
 * own errors to one of these closed codes; the error's text, the address or
 * file it read and anything in it are never sent.
 */
export const IMPORT_FAILURE_CODES = {
  'unsafe-url': 'The capture refused the address (blocked for safety).',
  'capture-failed':
    'The page could not be loaded or captured: unreachable, or blocking automated browsers.',
  'too-large': 'The page, its capture or the imported file was over a limit.',
  timeout: 'The capture outlived its deadline.',
  busy: 'No capture slot was free.',
  unavailable: 'Capturing is not available on this host.',
  'capture-error':
    'The capture service answered with an error not classified above.',
  network: 'The capture request did not reach the service.',
  'invalid-page':
    'The captured page or the imported file is not one the importer reads.',
  'conversion-failed':
    'Converting the captured page or the file into layers failed.',
  'open-failed': 'The created file could not be opened to fill it.',
  'write-failed': 'Writing the converted content into the file failed.',
  unknown: 'A failure not classified above.',
} as const;

export type ImportFailureCode = keyof typeof IMPORT_FAILURE_CODES;

export const IMPORT_FAILURE_CODE_LIST = Object.keys(IMPORT_FAILURE_CODES) as [
  ImportFailureCode,
  ...ImportFailureCode[],
];
