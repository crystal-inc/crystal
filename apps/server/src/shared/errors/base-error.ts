export abstract class AppError extends Error {
  abstract readonly code: string
  abstract readonly httpStatus: number

  constructor(message: string) {
    super(message)
    this.name = new.target.name
  }
}

export class UnsafeUrlError extends AppError {
  readonly code = 'UNSAFE_URL'
  readonly httpStatus = 400
}

export class CaptureFailedError extends AppError {
  readonly code = 'CAPTURE_FAILED'
  readonly httpStatus = 502
}

export class CaptureLimitExceededError extends AppError {
  readonly code = 'CAPTURE_LIMIT_EXCEEDED'
  readonly httpStatus = 413
}

export class ConfigError extends AppError {
  readonly code = 'CONFIG_ERROR'
  readonly httpStatus = 500
}
