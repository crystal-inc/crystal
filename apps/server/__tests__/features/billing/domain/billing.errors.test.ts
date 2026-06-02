import { describe, expect, it } from 'vitest'
import { AppError } from '@/shared/errors/base-error'
import {
  EntitlementDeniedError,
  PaymentRequiredError,
  SubscriptionNotFoundError,
  WebhookVerificationError,
} from '@/features/billing/domain/billing.errors'

describe('billing domain errors', () => {
  it('PaymentRequiredError → PAYMENT_REQUIRED / 402', () => {
    const err = new PaymentRequiredError('subscribe first')
    expect(err).toBeInstanceOf(AppError)
    expect(err.code).toBe('PAYMENT_REQUIRED')
    expect(err.httpStatus).toBe(402)
  })

  it('SubscriptionNotFoundError → SUBSCRIPTION_NOT_FOUND / 404', () => {
    const err = new SubscriptionNotFoundError('none')
    expect(err).toBeInstanceOf(AppError)
    expect(err.code).toBe('SUBSCRIPTION_NOT_FOUND')
    expect(err.httpStatus).toBe(404)
  })

  it('WebhookVerificationError → WEBHOOK_VERIFICATION_FAILED / 400', () => {
    const err = new WebhookVerificationError('bad signature')
    expect(err.code).toBe('WEBHOOK_VERIFICATION_FAILED')
    expect(err.httpStatus).toBe(400)
  })

  it('EntitlementDeniedError → ENTITLEMENT_DENIED / 403', () => {
    const err = new EntitlementDeniedError('upgrade required')
    expect(err.code).toBe('ENTITLEMENT_DENIED')
    expect(err.httpStatus).toBe(403)
  })
})
