import { generateId as defaultGenerateId } from '@repo/shared';
import type {
  Workspace,
  WorkspaceCatalog,
  WorkspaceId,
  WorkspaceLocation,
} from '@repo/workspace';

export interface CreateWorkspaceOptions {
  catalog: WorkspaceCatalog;
  location?: WorkspaceLocation;
  generateId?: () => string;
  now?: () => number;
}

export async function createWorkspace({
  catalog,
  location,
  generateId = defaultGenerateId,
  now = Date.now,
}: CreateWorkspaceOptions): Promise<Workspace> {
  const [identity, team] = await Promise.all([
    catalog.getLocalIdentity(),
    catalog.getCurrentTeam(),
  ]);
  const resolvedLocation: WorkspaceLocation = location ?? {
    kind: 'draft',
    teamId: team.id,
    ownerId: identity.userId,
  };
  const workspaceId = generateId() as WorkspaceId;

  return catalog.createWorkspace({
    id: workspaceId,
    name: 'Untitled',
    location: resolvedLocation,
    actorId: identity.userId,
    at: now(),
  });
}
