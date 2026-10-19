import { describe, expect, it } from 'vitest';
import { createTeamSchema, updateTeamSchema, teamsContract } from './contract';

describe('teams transport', () => {
  it('transport refuses actorId/tenantId/capabilities', () => {
    expect(
      createTeamSchema.parse({ name: ' Studio ', idempotencyKey: 'create-1' }),
    ).toEqual({ name: 'Studio', idempotencyKey: 'create-1' });
    for (const key of ['actorId', 'tenantId', 'capabilities']) {
      expect(
        createTeamSchema.safeParse({
          name: 'Studio',
          idempotencyKey: 'create-1',
          [key]: 'other',
        }).success,
      ).toBe(false);
    }
  });
});

it('bounds trimmed names and partial updates', () => {
  for (const name of ['', '  ', 'a'.repeat(257)])
    expect(
      createTeamSchema.safeParse({ name, idempotencyKey: 'key' }).success,
    ).toBe(false);
  expect(
    createTeamSchema.safeParse({ name: 'a'.repeat(256), idempotencyKey: 'key' })
      .success,
  ).toBe(true);
  expect(updateTeamSchema.safeParse({ teamId: 'team' }).success).toBe(false);
  expect(
    updateTeamSchema.safeParse({ teamId: 'team', description: null }).success,
  ).toBe(true);
  expect(
    updateTeamSchema.safeParse({
      teamId: 'team',
      description: 'a'.repeat(2001),
    }).success,
  ).toBe(false);
});
it('publishes complete teams and membership procedures', () => {
  expect(Object.keys(teamsContract).sort()).toEqual([
    'avatar',
    'create',
    'get',
    'invitations',
    'leave',
    'list',
    'management',
    'members',
    'restore',
    'transferOwnership',
    'trash',
    'update',
  ]);
  expect(Object.keys(teamsContract.members).sort()).toEqual([
    'block',
    'list',
    'remove',
    'unblock',
    'updateRole',
  ]);
  expect(Object.keys(teamsContract.invitations).sort()).toEqual([
    'cancel',
    'create',
    'list',
    'resend',
  ]);
  expect(Object.keys(teamsContract.avatar).sort()).toEqual([
    'cancel',
    'finalize',
    'prepare',
    'status',
  ]);
});

it('requires hosted membership projection and reuses the existing avatar protocol', () => {
  const team = {
    id: 'team',
    name: 'Studio',
    description: null,
    avatar: null,
    createdBy: 'user',
    createdAt: 0,
    updatedAt: 0,
    role: 'owner',
    contentAccess: 'edit',
    capabilities: {
      canView: true,
      canEdit: true,
      canCreateChild: true,
      canManageAccess: true,
      canTransfer: true,
      canTrash: true,
      canRestore: true,
      canExport: true,
    },
    authority: 'hosted',
    revision: 1,
  };
  const output = teamsContract.get['~orpc'].outputSchema;
  if (!output) throw new Error('Teams get must declare an output');
  expect(output.parse(team)).toEqual(team);
  expect(
    output.safeParse({ ...team, role: null, authority: 'local' }).success,
  ).toBe(false);
  const prepare = teamsContract.avatar.prepare['~orpc'].inputSchema;
  const status = teamsContract.avatar.status['~orpc'].outputSchema;
  if (!prepare || !status)
    throw new Error('Avatar operations must declare schemas');
  expect(
    prepare.safeParse({
      teamId: 'team',
      operationId: '12345678-1234-4234-8234-123456789012',
      byteLength: 1,
      sha256: 'a'.repeat(64),
    }).success,
  ).toBe(true);
  expect(status.parse({ state: 'published', team })).toEqual({
    state: 'published',
    team,
  });
  expect(status.safeParse({ state: 'published', profile: {} }).success).toBe(
    false,
  );
});

it('management pagination cannot supply authority and keeps privileged block absence explicit', () => {
  const input = teamsContract.management.get['~orpc'].inputSchema!;
  const request = {
    teamId: 'team',
    members: { page: { after: null, limit: 30 }, search: 'Ada' },
    blocked: { page: { after: null, limit: 30 } },
  };
  expect(input.parse(request)).toEqual(request);
  expect(input.safeParse({ ...request, activeOwnerCount: 2 }).success).toBe(
    false,
  );
  expect(
    input.safeParse({
      ...request,
      members: { ...request.members, actorId: 'other' },
    }).success,
  ).toBe(false);
  expect(
    input.safeParse({
      ...request,
      blocked: { page: { after: null, limit: 0 } },
    }).success,
  ).toBe(false);
});
