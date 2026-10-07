import { generateId as defaultGenerateId } from '@repo/shared';
import type { ProjectId, WorkspaceCatalog } from '@repo/workspace';

export interface CreateProjectOptions {
  catalog: WorkspaceCatalog;
  name: string;
  generateId?: () => string;
  now?: () => number;
}

export async function createProject({
  catalog,
  name,
  generateId = defaultGenerateId,
  now = Date.now,
}: CreateProjectOptions): Promise<ProjectId> {
  const trimmedName = name.trim();
  if (trimmedName.length === 0) {
    throw new Error('Project name is required.');
  }

  const [identity, team] = await Promise.all([
    catalog.getLocalIdentity(),
    catalog.getCurrentTeam(),
  ]);
  if (!team) throw new Error('Select a team before creating a project.');
  const created = await catalog.createProject({
    id: generateId() as ProjectId,
    teamId: team.id,
    name: trimmedName,
    actorId: identity.userId,
    at: now(),
  });

  return created.id;
}
