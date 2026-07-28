import { useMutation } from '@tanstack/react-query';
import type {
  CreateProjectInput,
  CreateWorkspaceInput,
  MoveWorkspaceInput,
  RenameWorkspaceInput,
  UserId,
  WorkspaceId,
} from '@repo/workspace';
import { useWorkspaceCatalog } from '../context/WorkspaceCatalogContext';

interface TrashWorkspaceInput {
  id: WorkspaceId;
  actorId: UserId;
  at: number;
}

interface RecordWorkspaceVisitInput {
  workspaceId: WorkspaceId;
  userId: UserId;
  at: number;
}

export function useWorkspaceMutations() {
  const { catalog, mutationOptions } = useWorkspaceCatalog();

  const createProject = useMutation({
    mutationFn: (input: CreateProjectInput) => catalog.createProject(input),
    ...mutationOptions,
  });
  const createWorkspace = useMutation({
    mutationFn: (input: CreateWorkspaceInput) => catalog.createWorkspace(input),
    ...mutationOptions,
  });
  const renameWorkspace = useMutation({
    mutationFn: (input: RenameWorkspaceInput) => catalog.renameWorkspace(input),
    ...mutationOptions,
  });
  const moveWorkspace = useMutation({
    mutationFn: (input: MoveWorkspaceInput) => catalog.moveWorkspace(input),
    ...mutationOptions,
  });
  const trashWorkspace = useMutation({
    mutationFn: ({ id, actorId, at }: TrashWorkspaceInput) =>
      catalog.trashWorkspace(id, actorId, at),
    ...mutationOptions,
  });
  const recordVisit = useMutation({
    mutationFn: ({ workspaceId, userId, at }: RecordWorkspaceVisitInput) =>
      catalog.recordVisit(workspaceId, userId, at),
    ...mutationOptions,
  });

  return {
    createProject,
    createWorkspace,
    renameWorkspace,
    moveWorkspace,
    trashWorkspace,
    recordVisit,
  };
}
