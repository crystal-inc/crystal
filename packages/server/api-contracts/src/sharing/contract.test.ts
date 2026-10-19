import { expect, it } from 'vitest';
import {
  invitationRecipientSchema,
  sharingContract,
  updateAudienceSchema,
  createResourceInvitationSchema,
} from './contract';

it('inspects and accepts an invitation by exactly one recipient identifier', () => {
  expect(invitationRecipientSchema.parse({ token: 'secret' })).toEqual({
    token: 'secret',
  });
  expect(invitationRecipientSchema.parse({ invitationId: 'invite' })).toEqual({
    invitationId: 'invite',
  });
  for (const input of [
    {},
    { token: '', invitationId: 'invite' },
    { token: 'secret', invitationId: 'invite' },
    { token: 'a'.repeat(257) },
    { invitationId: 'invite', actorId: 'other' },
  ])
    expect(invitationRecipientSchema.safeParse(input).success).toBe(false);
});
it('discriminates project and file audiences and routes team invitations separately', () => {
  expect(
    updateAudienceSchema.safeParse({
      resource: { kind: 'project', id: 'project' },
      access: 'project-default',
    }).success,
  ).toBe(false);
  expect(
    updateAudienceSchema.safeParse({
      resource: { kind: 'workspace', id: 'file' },
      access: 'inherit',
    }).success,
  ).toBe(false);
  expect(
    updateAudienceSchema.safeParse({
      resource: { kind: 'workspace', id: 'file' },
      access: 'view',
    }).success,
  ).toBe(true);
  expect(
    createResourceInvitationSchema.safeParse({
      resource: { kind: 'team', id: 'team' },
      email: 'a@example.com',
      level: 'view',
    }).success,
  ).toBe(false);
});
it('publishes sharing, links, invitations and access request procedures', () => {
  expect(Object.keys(sharingContract).sort()).toEqual([
    'accessRequests',
    'details',
    'grant',
    'inspect',
    'invitations',
    'links',
    'revoke',
    'updateAudience',
  ]);
  expect(Object.keys(sharingContract.invitations).sort()).toEqual([
    'accept',
    'cancel',
    'create',
    'inspect',
    'resend',
  ]);
  expect(Object.keys(sharingContract.accessRequests).sort()).toEqual([
    'approve',
    'availability',
    'create',
    'deny',
    'list',
  ]);
});

it('keeps team membership out of content grant, link and invitation mutations', () => {
  const requests = [
    [
      sharingContract.grant,
      {
        resource: { kind: 'team', id: 'team' },
        userId: 'target',
        level: 'view',
      },
    ],
    [
      sharingContract.revoke,
      { resource: { kind: 'team', id: 'team' }, grantId: 'grant' },
    ],
    [
      sharingContract.links.update,
      {
        resource: { kind: 'team', id: 'team' },
        mode: 'restricted',
        level: 'view',
      },
    ],
    [
      sharingContract.invitations.resend,
      { resource: { kind: 'team', id: 'team' }, invitationId: 'invite' },
    ],
    [
      sharingContract.invitations.cancel,
      { resource: { kind: 'team', id: 'team' }, invitationId: 'invite' },
    ],
  ] as const;
  for (const [procedure, input] of requests) {
    const schema = procedure['~orpc'].inputSchema;
    if (!schema) throw new Error('Content mutation must declare input');
    expect(schema.safeParse(input).success).toBe(false);
  }
});

it('limits every access-request input to content resources', () => {
  const cases = [
    [
      sharingContract.accessRequests.create,
      { resource: { kind: 'team', id: 'team' }, level: 'view' },
    ],
    [
      sharingContract.accessRequests.list,
      {
        resource: { kind: 'team', id: 'team' },
        page: { after: null, limit: 10 },
      },
    ],
    [
      sharingContract.accessRequests.approve,
      { resource: { kind: 'team', id: 'team' }, requestId: 'request' },
    ],
    [
      sharingContract.accessRequests.deny,
      { resource: { kind: 'team', id: 'team' }, requestId: 'request' },
    ],
  ] as const;
  for (const [procedure, value] of cases)
    expect(procedure['~orpc'].inputSchema?.safeParse(value).success).toBe(
      false,
    );
});

it('keeps sharing details and availability content-scoped with no authority inputs', async () => {
  for (const procedure of [
    sharingContract.details,
    sharingContract.accessRequests.availability,
  ]) {
    for (const resource of [
      { kind: 'project', id: 'project' },
      { kind: 'workspace', id: 'file' },
    ])
      expect(
        (
          await procedure['~orpc'].inputSchema!['~standard'].validate({
            resource,
          })
        ).issues,
      ).toBeUndefined();
    for (const input of [
      { resource: { kind: 'team', id: 'team' } },
      { resource: { kind: 'workspace', id: 'file' }, actorId: 'other' },
      {
        resource: { kind: 'workspace', id: 'file' },
        capabilities: { canManageAccess: true },
      },
    ])
      expect(
        (await procedure['~orpc'].inputSchema!['~standard'].validate(input))
          .issues,
      ).toBeDefined();
  }
});
