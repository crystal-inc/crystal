/**
 * Cross-cutting base for all application errors. Each subclass declares a stable `code` and the
 * `httpStatus` the transport maps it to. `shared` holds only this base and GENERIC errors
 * (e.g. `ConfigError`); feature-specific subclasses live in their feature's domain.
 */
export abstract class AppError extends Error {
  abstract readonly code: string
  abstract readonly httpStatus: number

  constructor(message: string) {
    super(message)
    this.name = new.target.name
  }
}

export class ConfigError extends AppError {
  readonly code = 'CONFIG_ERROR'
  readonly httpStatus = 500
}
