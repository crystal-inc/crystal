import { afterEach, describe, expect, it, vi } from 'vitest';
import { ORPCError } from '@orpc/client';
import {
  captureErrorMessage,
  renderWebLayers,
} from '@/features/web-import/api/captureClient';

const { capture } = vi.hoisted(() => ({ capture: vi.fn() }));
vi.mock('@/shared/api/client', () => ({
  apiClient: { capture: { renderWebLayers: capture } },
}));

afterEach(() => { capture.mockReset(); vi.unstubAllGlobals() })

it('requests a pixel-perfect import at a fixed original viewport', async () => {
  capture.mockResolvedValueOnce({
    layerTree: { root: {} },
    warnings: [],
    metrics: {},
  });
  await renderWebLayers('https://example.com', 800);
  expect(capture).toHaveBeenCalledWith({
    url: 'https://example.com',
    viewport: { width: 800, height: 900, pixelRatio: 1, fullHeight: true },
    mode: 'pixel-perfect',
    formatVersion: 2,
  });
});

it('captures at the current Retina density so imported text is not upscaled from a low-resolution bitmap', async () => {
  vi.stubGlobal('devicePixelRatio', 2)
  capture.mockResolvedValueOnce({ layerTree: { root: {} }, warnings: [], metrics: {} })
  await renderWebLayers('https://example.com')
  expect(capture).toHaveBeenLastCalledWith({ url: 'https://example.com', viewport: { width: 1440, height: 900, pixelRatio: 2, fullHeight: true }, mode: 'pixel-perfect', formatVersion: 2 })
})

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
