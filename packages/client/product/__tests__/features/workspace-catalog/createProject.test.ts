import { describe, expect, it, vi } from 'vitest';
import type {
  CreateProjectInput,
  Project,
  ProjectId,
  TeamId,
  WorkspaceCatalog,
} from '@repo/workspace';
import { createProject } from '@/features/workspace-catalog/application/createProject';
import {
  createFakeWorkspaceCatalog,
  fakeTeamId,
  fakeUserId,
} from './_fakeCatalog';

function project(input: CreateProjectInput, id = input.id): Project {
  return {
    id,
    teamId: input.teamId,
    name: input.name,
    sortKey: input.name,
    createdBy: input.actorId,
    updatedBy: input.actorId,
    createdAt: input.at,
    updatedAt: input.at,
    trashedAt: null,
  };
}

describe('createProject', () => {
  it('trims the name, creates in the current team with actor/time, and returns the catalog canonical ID', async () => {
    const fake = createFakeWorkspaceCatalog();
    const generatedId = 'generated-project' as ProjectId;
    const canonicalId = 'canonical-project' as ProjectId;
    fake.catalog.createProject = vi.fn(async (input) =>
      project(input, canonicalId),
    );

    const result = await createProject({
      catalog: fake.catalog,
      name: '  Launch site  ',
      generateId: () => generatedId,
      now: () => 42,
    });

    expect(fake.catalog.getLocalIdentity).toHaveBeenCalledOnce();
    expect(fake.catalog.getCurrentTeam).toHaveBeenCalledOnce();
    expect(fake.catalog.createProject).toHaveBeenCalledWith({
      id: generatedId,
      teamId: fakeTeamId,
      name: 'Launch site',
      actorId: fakeUserId,
      at: 42,
    });
    expect(result).toBe(canonicalId);
  });

  it('rejects an empty trimmed name without creating a project', async () => {
    const fake = createFakeWorkspaceCatalog();

    await expect(
      createProject({
        catalog: fake.catalog,
        name: ' \n\t ',
        generateId: () => 'unused' as ProjectId,
      }),
    ).rejects.toThrow('Project name is required');

    expect(fake.catalog.createProject).not.toHaveBeenCalled();
  });

  it('explicitly allows duplicate names without consulting the project list', async () => {
    const fake = createFakeWorkspaceCatalog();
    const ids = ['first-project', 'second-project'] as ProjectId[];
    fake.catalog.createProject = vi.fn(async (input) => project(input));

    const first = await createProject({
      catalog: fake.catalog,
      name: 'Same name',
      generateId: () => ids.shift()!,
    });
    const second = await createProject({
      catalog: fake.catalog,
      name: 'Same name',
      generateId: () => ids.shift()!,
    });

    expect(first).not.toBe(second);
    expect(fake.catalog.createProject).toHaveBeenCalledTimes(2);
    expect(fake.catalog.listProjects).not.toHaveBeenCalled();
  });

  it('uses the shared default generator without mutating a global generator', async () => {
    const fake = createFakeWorkspaceCatalog();
    const inputs: CreateProjectInput[] = [];
    fake.catalog.createProject = vi.fn(async (input) => {
      inputs.push(input);
      return project(input);
    }) as WorkspaceCatalog['createProject'];

    const first = await createProject({
      catalog: fake.catalog,
      name: 'First',
    });
    const second = await createProject({
      catalog: fake.catalog,
      name: 'Second',
    });

    expect(first).toBe(inputs[0]!.id);
    expect(second).toBe(inputs[1]!.id);
    expect(first).not.toBe(second);
    expect(first.length).toBeGreaterThan(0);
    expect(second.length).toBeGreaterThan(0);
  });
});

it('creates in the explicitly opened team while personal space remains selected', async () => {
  const fake = createFakeWorkspaceCatalog();
  vi.mocked(fake.catalog.getCurrentTeam).mockResolvedValue(null);
  fake.catalog.createProject = vi.fn(async (input) => project(input));
  const input = {
    catalog: fake.catalog,
    name: 'Route project',
    teamId: 'opened-team' as TeamId,
    generateId: () => 'route-project',
    now: () => 42,
  };
  expect(await createProject(input)).toBe('route-project');
  expect(fake.catalog.createProject).toHaveBeenCalledWith({
    id: 'route-project',
    teamId: 'opened-team',
    name: 'Route project',
    actorId: fakeUserId,
    at: 42,
  });
  expect(fake.catalog.setCurrentTeam).not.toHaveBeenCalled();
});
