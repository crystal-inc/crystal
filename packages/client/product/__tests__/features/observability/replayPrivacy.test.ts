import { expect, it } from 'vitest';
import { sanitizeReplayProperties } from '@/features/observability/replayPrivacy';
it('keeps visual snapshots while excluding nested plugins and private URLs', () => {
  const safe = sanitizeReplayProperties(
    {
      distinct_id: 'a',
      $session_id: crypto.randomUUID(),
      $current_url: 'https://customer.test/private?token=secret',
      $set: { private: 'secret' },
      $snapshot_data: [
        {
          type: 4,
          data: {
            href: 'https://customer.test/private?token=secret',
            width: 10,
            height: 20,
          },
        },
        { type: 6, data: { plugin: 'console', payload: 'secret' } },
        {
          type: 2,
          data: {
            node: {
              type: 2,
              attributes: { src: 'https://customer.test/private?token=secret' },
            },
          },
        },
      ],
    },
    'tauri://localhost',
  );
  expect(JSON.stringify(safe)).not.toContain('secret');
  expect(JSON.stringify(safe)).not.toContain('customer');
  expect(safe.$snapshot_data as unknown[]).toHaveLength(2);
});
it('rejects precompressed recorder events whose nested content cannot be inspected', () => {
  const properties = sanitizeReplayProperties(
    {
      $snapshot_data: [
        { type: 2, cv: '2024-10', data: 'opaque compressed customer content' },
      ],
    },
    'http://app.test',
  );
  expect(properties.$snapshot_data).toEqual([]);
});
