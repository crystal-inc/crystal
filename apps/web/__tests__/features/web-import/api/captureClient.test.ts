import { describe, expect, it } from 'vitest';
import { ORPCError } from '@orpc/client';
import { captureErrorMessage } from '@/features/web-import/api/captureClient';

describe('captureErrorMessage', () => {
  it('maps UNSAFE_URL to a safety message', () => {
    expect(captureErrorMessage(new ORPCError('UNSAFE_URL'))).toBe(
      "That URL can't be imported (blocked for safety).",
    );
  });

  it('maps CAPTURE_LIMIT_EXCEEDED to a size message', () => {
    expect(captureErrorMessage(new ORPCError('CAPTURE_LIMIT_EXCEEDED'))).toBe(
      'That page is too large to import.',
    );
  });

  it('maps CAPTURE_FAILED to an unreachable/blocked message', () => {
    expect(captureErrorMessage(new ORPCError('CAPTURE_FAILED'))).toBe(
      "Couldn't capture that page — it may block automated browsers or be unreachable.",
    );
  });

  it('falls back to a generic message for an unknown oRPC code', () => {
    expect(captureErrorMessage(new ORPCError('SOMETHING_ELSE'))).toBe(
      'Import failed. Please try again.',
    );
  });

  it('falls back to a generic message for a non-oRPC error', () => {
    expect(captureErrorMessage(new Error('boom'))).toBe(
      'Import failed. Please try again.',
    );
  });

  it('falls back to a generic message for a non-error value', () => {
    expect(captureErrorMessage('boom')).toBe('Import failed. Please try again.');
    expect(captureErrorMessage(null)).toBe('Import failed. Please try again.');
    expect(captureErrorMessage(undefined)).toBe('Import failed. Please try again.');
  });
});
