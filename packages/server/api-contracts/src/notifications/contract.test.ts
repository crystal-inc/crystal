import { expect, it } from 'vitest';
import { notificationsContract } from './contract';
import { notificationRecordSchema, resourceCatalogEventSchema } from './types';

it('does not store historical private presentation or raw invitation tokens', () => {
  const notification = {
    id: 'notification',
    kind: 'invitation',
    resource: null,
    invitationId: 'invite',
    readAt: null,
    createdAt: 0,
  };
  expect(notificationRecordSchema.parse(notification)).toEqual(notification);
  for (const key of ['token', 'email', 'name'])
    expect(
      notificationRecordSchema.safeParse({ ...notification, [key]: 'private' })
        .success,
    ).toBe(false);
});
it('supports filtered resource changes and explicit account resynchronization', () => {
  expect(
    resourceCatalogEventSchema.parse({ seq: 0, kind: 'resync-required' }),
  ).toEqual({ seq: 0, kind: 'resync-required' });
  expect(
    resourceCatalogEventSchema.safeParse({ seq: -1, kind: 'resync-required' })
      .success,
  ).toBe(false);
  expect(Object.keys(notificationsContract).sort()).toEqual([
    'list',
    'markRead',
    'teamActivity',
  ]);
});
