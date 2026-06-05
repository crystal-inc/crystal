import { AppError } from '../../../shared/errors/base-error'

/**
 * Billing-feature domain errors. Each extends the cross-cutting `AppError` base and carries a stable
 * `code` + the HTTP status the transport maps it to. They live with the feature (not in `shared`)
 * so `shared` stays free of feature-specific subclasses.
 *
 * SKELETON: declarations only — no error is thrown by any wired code path yet.
 */

/** The action requires payment the customer hasn't made (no active subscription / past_due). */
export class PaymentRequiredError extends AppError {
  readonly code = 'PAYMENT_REQUIRED'
  readonly httpStatus = 402
}

/** No subscription exists for the requested customer / id. */
export class SubscriptionNotFoundError extends AppError {
  readonly code = 'SUBSCRIPTION_NOT_FOUND'
  readonly httpStatus = 404
}

/** A webhook payload failed signature verification against the raw body + signing secret. */
export class WebhookVerificationError extends AppError {
  readonly code = 'WEBHOOK_VERIFICATION_FAILED'
  readonly httpStatus = 400
}

/** The customer's plan does not grant the requested entitlement. */
export class EntitlementDeniedError extends AppError {
  readonly code = 'ENTITLEMENT_DENIED'
  readonly httpStatus = 403
}
