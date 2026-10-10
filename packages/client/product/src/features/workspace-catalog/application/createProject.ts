import { generateId as defaultGenerateId } from '@repo/shared';
import type { ProjectId, TeamId, WorkspaceCatalog } from '@repo/workspace';

export interface CreateProjectOptions {
  catalog: WorkspaceCatalog;
  name: string;
  teamId?: TeamId;
  generateId?: () => string;
  now?: () => number;
}

export async function createProject({
  catalog,
  name,
  teamId,
  generateId = defaultGenerateId,
  now = Date.now,
}: CreateProjectOptions): Promise<ProjectId> {
  const trimmedName = name.trim();
  if (trimmedName.length === 0) {
    throw new Error('Project name is required.');
  }

  const [identity, team] = await Promise.all([
    catalog.getLocalIdentity(),
    teamId === undefined ? catalog.getCurrentTeam() : Promise.resolve(null),
  ]);
  const targetTeamId = teamId ?? team?.id;
  if (!targetTeamId)
    throw new Error('Select a team before creating a project.');
  const created = await catalog.createProject({
    id: generateId() as ProjectId,
    teamId: targetTeamId,
    name: trimmedName,
    actorId: identity.userId,
    at: now(),
  });

  return created.id;
}
