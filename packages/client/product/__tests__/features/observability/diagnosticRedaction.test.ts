import { expect, it } from 'vitest';
import { redactDiagnostic } from '@/features/observability/redactDiagnostic';

it('keeps symbolication coordinates while excluding messages, variables, source context and customer URLs', () => {
  const event = redactDiagnostic(
    {
      event_id: 'a'.repeat(32),
      timestamp: 123,
      user: { id: 'a', email: 'private@example.test' },
      extra: { secret: 'private' },
      exception: {
        values: [
          {
            type: 'TypeError',
            value: 'private',
            mechanism: { type: 'generic', data: { secret: 'private' } },
            stacktrace: {
              frames: [
                {
                  filename: 'tauri://localhost/assets/main-abc123.js',
                  lineno: 4,
                  colno: 8,
                  vars: { secret: 'private' },
                  pre_context: ['private'],
                },
                { filename: '/Users/private/project/source.ts', lineno: 1 },
                { filename: 'https://customer.test/private', lineno: 1 },
              ],
            },
          },
        ],
      },
    },
    'release',
    'tauri://localhost',
  );
  expect(JSON.stringify(event)).not.toContain('private');
  expect(event.exception?.values?.[0]?.stacktrace?.frames).toEqual([
    {
      filename: 'app:///assets/main-abc123.js',
      lineno: 4,
      colno: 8,
      in_app: true,
    },
  ]);
  expect(event.user).toEqual({ id: 'a' });
});

it('keeps the environment the build files its errors under, and only that', () => {
  const event = redactDiagnostic(
    { environment: 'production-from-sdk', exception: { values: [] } },
    'release',
    'tauri://localhost',
    'development',
  );
  expect(event.environment).toBe('development');
  expect(
    redactDiagnostic({ environment: 'leaked' }, 'release', 'tauri://localhost')
      .environment,
  ).toBeUndefined();
});

it('drops any tag or fingerprint outside the fixed diagnostic codes', () => {
  const event = redactDiagnostic(
    {
      tags: {
        error_code: 'private',
        thrown_value: 'string',
        page_age: 'under-1m',
      },
      fingerprint: ['private'],
      exception: { values: [{ mechanism: { synthetic: true } }] },
    },
    'release',
    'tauri://localhost',
  );
  expect(JSON.stringify(event)).not.toContain('private');
  expect(event.tags).toBeUndefined();
  expect(event.fingerprint).toBeUndefined();
  const known = redactDiagnostic(
    {
      tags: {
        error_code: 'react',
        thrown_value: 'object',
        thrown_detail: 'private',
        native_command: 'private',
        page_age: 'under-1m',
        page: 'private',
      },
    },
    'release',
    'tauri://localhost',
  );
  expect(known.tags).toEqual({
    error_code: 'react',
    thrown_value: 'object',
    page_age: 'under-1m',
  });
});
