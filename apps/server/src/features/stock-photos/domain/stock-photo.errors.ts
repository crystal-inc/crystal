import { AppError } from '../../../shared/errors/base-error'

/**
 * Stock-photos domain errors. Each extends the cross-cutting `AppError` base and carries a stable
 * `code` + the HTTP status the transport maps it to. Lives with the feature (not in `shared`) so
 * `shared` stays free of feature-specific subclasses.
 */
export class NoStockPhotoProviderError extends AppError {
  readonly code = 'NO_STOCK_PHOTO_PROVIDER'
  readonly httpStatus = 503
}

export class StockPhotoSearchFailedError extends AppError {
  readonly code = 'STOCK_PHOTO_SEARCH_FAILED'
  readonly httpStatus = 502
}
