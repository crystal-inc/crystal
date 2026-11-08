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
