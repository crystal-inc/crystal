import { describe, expect, it } from 'vitest';
import {
  hostedCatalogBootstrapV2Schema,
  pageInputSchema,
  resourceCapabilitiesSchema,
  workspaceLocationSchema,
  resourceIdSchema,
  resourceRevisionSchema,
  resourceTimestampSchema,
  workspaceQuerySchema,
} from './types';

import {
  catalogContract,
  listCatalogProjectsSchema,
  createCatalogWorkspaceSchema,
  updateCatalogProjectSchema,
  transferPreviewSchema,
} from './contract';

describe('catalog DTOs', () => {
  it('requires the V2 capability and a real nullable selected team', () => {
    const bootstrap = {
      userId: 'user',
      selectedTeamId: null,
      capabilities: { catalog: 2, teamsEnabled: true },
    };
    expect(hostedCatalogBootstrapV2Schema.parse(bootstrap)).toEqual(bootstrap);
    expect(
      hostedCatalogBootstrapV2Schema.safeParse({
        ...bootstrap,
        capabilities: { catalog: 1, teamsEnabled: true },
      }).success,
    ).toBe(false);
    expect(
      hostedCatalogBootstrapV2Schema.safeParse({
        ...bootstrap,
        tenantId: 'injected',
      }).success,
    ).toBe(false);
  });
  it('bounds page sizes and rejects extra actor metadata', () => {
    for (const limit of [1, 100])
      expect(pageInputSchema.safeParse({ after: null, limit }).success).toBe(
        true,
      );
    for (const limit of [0, 101, 1.5])
      expect(pageInputSchema.safeParse({ after: null, limit }).success).toBe(
        false,
      );
    expect(
      pageInputSchema.safeParse({ after: null, limit: 20, actorId: 'other' })
        .success,
    ).toBe(false);
  });
  it('keeps drafts outside teams and requires every capability flag', () => {
    expect(
      workspaceLocationSchema.parse({ kind: 'draft', userId: 'user' }),
    ).toEqual({ kind: 'draft', userId: 'user' });
    expect(
      workspaceLocationSchema.safeParse({
        kind: 'draft',
        userId: 'user',
        teamId: 'other',
      }).success,
    ).toBe(false);
    expect(
      resourceCapabilitiesSchema.safeParse({ canView: true }).success,
    ).toBe(false);
  });
});

it('keeps mutation ownership and draft placement server resolved', () => {
  const input = {
    id: 'file',
    name: 'File',
    location: { kind: 'draft' },
    idempotencyKey: 'create',
  };
  expect(createCatalogWorkspaceSchema.parse(input)).toEqual(input);
  for (const key of [
    'actorId',
    'tenantId',
    'capabilities',
    'createdBy',
    'updatedBy',
    'at',
  ])
    expect(
      createCatalogWorkspaceSchema.safeParse({ ...input, [key]: 'other' })
        .success,
    ).toBe(false);
  expect(
    createCatalogWorkspaceSchema.safeParse({
      ...input,
      location: { kind: 'draft', userId: 'other' },
    }).success,
  ).toBe(false);
  expect(
    createCatalogWorkspaceSchema.safeParse({
      ...input,
      location: { kind: 'project', projectId: 'project', teamId: 'other' },
    }).success,
  ).toBe(false);
  expect(
    updateCatalogProjectSchema.safeParse({ projectId: 'project' }).success,
  ).toBe(false);
});
it('refuses invalid whole project and file transfer destinations', () => {
  expect(
    transferPreviewSchema.safeParse({
      resource: { kind: 'project', id: 'project' },
      destination: { kind: 'draft' },
    }).success,
  ).toBe(false);
  expect(
    transferPreviewSchema.safeParse({
      resource: { kind: 'workspace', id: 'file' },
      destination: { kind: 'team', teamId: 'team' },
    }).success,
  ).toBe(false);
  expect(
    transferPreviewSchema.safeParse({
      resource: { kind: 'team', id: 'team' },
      destination: { kind: 'team', teamId: 'other' },
    }).success,
  ).toBe(false);
  expect(
    transferPreviewSchema.safeParse({
      resource: { kind: 'project', id: 'project' },
      destination: { kind: 'team', teamId: 'other' },
    }).success,
  ).toBe(true);
});
it('publishes the complete catalog and preview procedure registry', () => {
  expect(Object.keys(catalogContract).sort()).toEqual([
    'bootstrap',
    'drafts',
    'events',
    'favorites',
    'pagePreviews',
    'preferences',
    'previews',
    'projects',
    'sharedWithMe',
    'transfers',
    'trash',
    'visits',
    'workspaces',
  ]);
  expect(Object.keys(catalogContract.previews).sort()).toEqual([
    'beginGeneration',
    'commitGeneration',
    'failGeneration',
    'getManifest',
    'getManifests',
    'markStale',
    'readAsset',
  ]);
  expect(Object.keys(catalogContract.pagePreviews).sort()).toEqual([
    'list',
    'readAsset',
  ]);
});

it('validates safe identifiers, integral clocks and positive revisions', () => {
  expect(resourceIdSchema.parse('file_uuid:v1.2-a')).toBe('file_uuid:v1.2-a');
  for (const id of ['', 'with space', 'path/escape', 'a'.repeat(257)])
    expect(resourceIdSchema.safeParse(id).success).toBe(false);
  for (const value of [-1, 0.5, Number.MAX_SAFE_INTEGER + 1, Infinity])
    expect(resourceTimestampSchema.safeParse(value).success).toBe(false);
  expect(resourceTimestampSchema.parse(0)).toBe(0);
  expect(resourceRevisionSchema.safeParse(0).success).toBe(false);
  expect(resourceRevisionSchema.parse(1)).toBe(1);
  for (const kind of ['drafts', 'shared-with-me', 'favorites']) {
    expect(workspaceQuerySchema.safeParse({ kind }).success).toBe(true);
    expect(
      workspaceQuerySchema.safeParse({ kind, userId: 'other' }).success,
    ).toBe(false);
  }
});

it('separates creating a child resource from editing existing content', () => {
  const capabilities = {
    canView: true,
    canEdit: false,
    canCreateChild: true,
    canManageAccess: true,
    canTransfer: false,
    canTrash: false,
    canRestore: false,
    canExport: true,
  };
  expect(resourceCapabilitiesSchema.parse(capabilities)).toEqual(capabilities);
});

it('lists shared projects without a Team directory while retaining strict legacy Team input', () => {
  const page = { after: null, limit: 20 };
  expect(
    listCatalogProjectsSchema.parse({ kind: 'shared-with-me', page }),
  ).toEqual({ kind: 'shared-with-me', page });
  expect(listCatalogProjectsSchema.parse({ teamId: 'team', page })).toEqual({
    teamId: 'team',
    page,
  });
  for (const extra of [
    { teamId: 'team' },
    { actorId: 'other' },
    { tenantId: 'foreign' },
    { capabilities: { canView: true } },
  ])
    expect(
      listCatalogProjectsSchema.safeParse({
        kind: 'shared-with-me',
        page,
        ...extra,
      }).success,
    ).toBe(false);
  expect(listCatalogProjectsSchema.safeParse({ page }).success).toBe(false);
});
