export class DocumentMigrationError extends Error {
  readonly code:
    | 'INVALID_MIGRATION_REGISTRY'
    | 'UNSUPPORTED_DOCUMENT_VERSION'
    | 'MISSING_DOCUMENT_MIGRATION'
    | 'DOCUMENT_MIGRATION_FAILED';

  constructor(
    code: DocumentMigrationError['code'],
    message: string,
    options?: ErrorOptions,
  ) {
    super(message, options);
    this.name = 'DocumentMigrationError';
    this.code = code;
  }
}
