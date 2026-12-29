import { expect, it } from 'vitest';
import {
  describeDiagnosticOrigin,
  windowErrorDetail,
} from '@/features/observability/diagnosticOrigin';

it('names browser window errors that come without an error object', () => {
  const detail = (init: ErrorEventInit) =>
    windowErrorDetail(new ErrorEvent('error', init));
  expect(
    detail({
      message: 'ResizeObserver loop completed with undelivered notifications.',
    }),
  ).toBe('resize-observer-loop');
  expect(detail({ message: 'Script error.' })).toBe('cross-origin-script');
  expect(detail({ message: 'private' })).toBeUndefined();
  expect(
    detail({ message: 'Script error.', error: new Error('private') }),
  ).toBeUndefined();
});

it('names a DOMException only by a standard name', () => {
  const origin = (name: string) =>
    describeDiagnosticOrigin(
      new DOMException('private', name),
      'unhandled-promise',
    );
  expect(origin('QuotaExceededError')).toMatchObject({
    thrown_value: 'dom-exception',
    thrown_detail: 'QuotaExceededError',
  });
  expect(JSON.stringify(origin('private'))).not.toContain('private');
});

it('names a shell command rejection by its shape, never by what it holds', () => {
  const origin = describeDiagnosticOrigin(
    { kind: 'artifactCorrupt', plugin_id: 'private' },
    'unhandled-promise',
  );
  expect(origin.thrown_detail).toBe('kind-command');
  expect(JSON.stringify(origin)).not.toContain('private');
});

it('accepts a window error event that carries no message', () => {
  expect(windowErrorDetail(new Event('error') as ErrorEvent)).toBeUndefined();
});
